import { h, swap, icon, button, field, input, toast, dialog, dayText, plural } from './ui.js';
import { countryName, searchCountries } from '/shared/countries.mjs';
import { dashboard } from './views/dashboard.js';
import { jobsView } from './views/jobs.js';
import { jobPage } from './views/job.js';
import { applications } from './views/applications.js';
import { draftPage } from './views/draft.js';
import { inbox, threadPage } from './views/inbox.js';
import { profiles, cv } from './views/profiles.js';
import { visa } from './views/visa.js';
import { connections } from './views/connections.js';

const app = document.getElementById('app');
export const store = { state: null };

export async function api(method, path, body, headers = {}) {
  const init = method === 'GET' ? {} : { method, headers: { 'content-type': 'application/json', ...headers }, body: body instanceof Blob ? body : JSON.stringify(body ?? {}) };
  let r;
  try { r = await fetch(`/api${path}`, init); } catch { throw new Error('Waypoint is not reachable. Check your connection and try again.'); }
  const v = await r.json().catch(() => ({}));
  if (r.status === 401 && path !== '/sign-in') { signIn('You were signed out. Sign in to continue.'); throw new Error('Signed out.'); }
  if (!r.ok) throw Object.assign(new Error(v.error || 'Something went wrong. Try again.'), { status: r.status, data: v });
  return v;
}
export const get = (p) => api('GET', p), post = (p, b) => api('POST', p, b), put = (p, b) => api('PUT', p, b), patch = (p, b) => api('PATCH', p, b), del = (p) => api('DELETE', p);
export async function refresh() { store.state = await get('/state'); return store.state; }
// Waits for a task another service is doing. Resolves when it is done, throws its message if it failed.
export async function task(id, { every = 1000, limit = 90 } = {}) {
  for (let i = 0; i < limit; i++) { const t = await get(`/tasks/queue/${id}`); if (t.status === 'done') return; if (t.status === 'failed') throw new Error(t.error || 'That did not work.'); await new Promise((r) => setTimeout(r, every)); }
  throw new Error('This is taking longer than usual. It keeps running; look again in a minute.');
}

/* ---- Address bar: the page, plus ?country= for the current tab ---- */
export const params = () => new URLSearchParams(location.search);
export const country = () => params().get('country');
export function href(path, extra = {}) {
  const [p, q] = path.split('?'), s = new URLSearchParams(q), c = 'country' in extra ? extra.country : country();
  if (c) s.set('country', c); else s.delete('country');
  for (const [k, v] of Object.entries(extra)) if (k !== 'country') { if (v) s.set(k, v); else s.delete(k); }
  return `${p}${[...s].length ? `?${s}` : ''}`;
}
let leaveCheck = null;
export const guardLeave = (fn) => { leaveCheck = fn; };
export function go(path, { replace } = {}) { if (leaveCheck?.() && !confirm('You have unsaved changes. Leave without saving?')) return; leaveCheck = null; history[replace ? 'replaceState' : 'pushState'](null, '', path); render(true); }
window.addEventListener('popstate', () => { leaveCheck = null; render(true); });
window.addEventListener('beforeunload', (e) => { if (leaveCheck?.()) e.preventDefault(); });
document.addEventListener('click', (e) => {
  const a = e.target.closest('a[href^="/"]');
  if (!a || a.target || a.hasAttribute('download') || e.metaKey || e.ctrlKey || e.shiftKey || e.button || /^\/(api|auth|connections\/gmail)\//.test(a.getAttribute('href'))) return;
  e.preventDefault(); document.querySelector('dialog[open]')?.close(); go(a.getAttribute('href'));
});

const NAV = [['/', 'Dashboard', 'dashboard'], ['/jobs', 'Find jobs', 'search'], ['/saved', 'Saved jobs', 'bookmark'], ['/applications', 'Applications', 'applications'], ['/inbox', 'Inbox', 'mail'], ['/profiles', 'Profiles & CVs', 'profile'], ['/visa', 'Visa guide', 'visa'], ['/connections', 'Connections', 'plug']];
const ROUTES = [[/^\/$/, dashboard, '/'], [/^\/jobs$/, (m) => jobsView('all', m), '/jobs'], [/^\/saved$/, () => jobsView('saved'), '/saved'], [/^\/jobs\/([\w-]+)$/, jobPage, '/jobs'], [/^\/applications$/, applications, '/applications'], [/^\/drafts\/([\w-]+)$/, draftPage, '/applications'],
  [/^\/inbox$/, inbox, '/inbox'], [/^\/inbox\/([\w-]+)$/, threadPage, '/inbox'], [/^\/profiles$/, profiles, '/profiles'], [/^\/profiles\/([\w-]+)\/cv$/, cv, '/profiles'], [/^\/visa$/, visa, '/visa'], [/^\/connections$/, connections, '/connections']];

let main = null, turn = 0;
export async function render(top = false) {
  const mine = ++turn, hit = ROUTES.map(([re, fn, nav]) => [location.pathname.match(re), fn, nav]).find(([m]) => m);
  if (!store.state) await refresh();
  if (mine !== turn) return;
  shell(hit?.[2]);
  if (!hit) return void swap(main, h('div', { class: 'page' }, h('h1', null, 'Page not found'), h('p', null, 'That address does not lead anywhere in Waypoint.'), h('a', { class: 'btn primary', href: '/' }, 'Go to the dashboard')));
  if (top) main.replaceChildren(skeleton());
  try {
    const view = await hit[1](...hit[0].slice(1));
    if (mine !== turn) return;
    swap(main, view);
    document.title = `${main.querySelector('h1')?.textContent || 'Waypoint'} · Waypoint`;
    if (top) { scrollTo({ top: 0, behavior: 'instant' }); main.focus({ preventScroll: true }); }
  } catch (e) {
    if (mine !== turn || e.message === 'Signed out.') return;
    swap(main, h('div', { class: 'page' }, h('h1', null, e.status === 404 ? 'Not found' : 'This page could not load'), h('p', null, e.message), button('Try again', () => render(true), { kind: 'primary' })));
  }
}
const skeleton = () => h('div', { class: 'page', 'aria-busy': 'true' }, h('div', { class: 'sk sk-title' }), h('div', { class: 'sk sk-band' }), h('div', { class: 'sk sk-list' }));

export const logo = () => h('a', { class: 'logo', href: '/', 'aria-label': 'Waypoint dashboard' }, h('img', { src: '/logo.svg', alt: '', width: 30, height: 25 }), h('span', null, 'Waypoint'));
function shell(current) {
  const s = store.state, c = country(), here = location.pathname, pinned = s.countries.filter((x) => x.pinned);
  // A tab keeps you on the same list; from a single job or draft it goes to the dashboard for that country.
  const base = NAV.some(([p]) => p === here) ? here : '/';
  const tab = (code, label, short) => h('a', { class: 'tab', href: href(base, { country: code }), 'aria-current': (c || null) === code ? 'page' : null, title: label }, h('span', { class: 'long' }, label), short && h('span', { class: 'short', 'aria-hidden': 'true' }, short));
  const unpinned = c && !pinned.some((x) => x.code === c);
  const side = h('nav', { class: 'side', id: 'side', 'aria-label': 'Main' }, logo(), h('ul', null, NAV.map(([p, label, ic]) => h('li', null, h('a', { href: href(p), 'aria-current': p === current ? 'page' : null }, icon(ic), h('span', null, label), p === '/inbox' && s.threads_to_review ? h('span', { class: 'count', title: `${plural(s.threads_to_review, 'conversation')} to match` }, s.threads_to_review) : null)))),
    h('div', { class: 'side-foot' }, h('button', { type: 'button', onclick: async () => { await post('/sign-out'); store.state = null; signIn(); } }, icon('signout'), h('span', null, 'Sign out'))));
  const bar = h('header', { class: 'top' }, h('button', { type: 'button', class: 'icon-btn menu', 'aria-label': 'Menu', 'aria-controls': 'side', onclick: () => document.body.classList.toggle('nav-open') }, icon('menu')),
    h('nav', { class: 'tabs', 'aria-label': 'Countries' }, tab(null, 'All countries'), pinned.map((x) => tab(x.code, countryName(x.code), pinned.length > 4 ? x.code : null)), unpinned && tab(c, countryName(c))),
    h('button', { type: 'button', class: 'icon-btn', 'aria-label': 'Add or remove countries', title: 'Add or remove countries', onclick: countryPicker }, icon('plus')),
    h('button', { type: 'button', class: 'icon-btn', 'aria-label': 'What needs attention', title: 'What needs attention', onclick: attention }, icon('bell')));
  document.body.classList.remove('nav-open');
  if (!main) { main = h('main', { id: 'main', tabindex: -1 }); }
  swap(app, h('a', { class: 'skip', href: '#main', onclick: (e) => { e.preventDefault(); main.focus(); } }, 'Skip to content'), side, h('div', { class: 'scrim', onclick: () => document.body.classList.remove('nav-open') }), h('div', { class: 'col' }, bar, main));
  app.querySelector('.tab[aria-current]')?.scrollIntoView({ block: 'nearest', inline: 'nearest' });
}

export function countryPicker() {
  dialog('Your countries', () => {
    const list = h('ul', { class: 'pick' }), box = input('q', '', { type: 'search', placeholder: 'Austria, DE or EU' });
    const draw = () => {
      const pinned = new Set(store.state.countries.filter((x) => x.pinned).map((x) => x.code));
      const found = searchCountries(box.value).sort((a, b) => pinned.has(b.code) - pinned.has(a.code));
      swap(list, found.length ? found.map((x) => h('li', null, h('span', null, x.name, h('code', null, x.code)), pinned.has(x.code)
        ? button('Remove', async () => { await post(`/countries/${x.code}/unpin`); await refresh(); draw(); if (country() === x.code) go(href(location.pathname, { country: null })); else render(); }, { kind: 'small', 'aria-label': `Remove ${x.name}` })
        : button('Add', async () => { await put(`/countries/${x.code}`, { add: true }); await refresh(); draw(); render(); }, { kind: 'small primary', 'aria-label': `Add ${x.name}` }))) : h('li', { class: 'none' }, 'No country matches that.'));
    };
    box.addEventListener('input', draw); draw();
    return [field('Search by name or code', box), list, h('p', { class: 'hint' }, 'Removing a tab only hides the shortcut. Its jobs, applications and mail stay under All countries.')];
  });
}

async function attention() {
  const d = await get(`/dashboard${country() ? `?country=${country()}` : ''}`);
  dialog('What needs attention', () => { const items = needs(d); return items.length ? h('ul', { class: 'needs' }, items) : h('p', null, 'Nothing is waiting for you.'); });
}
// One list of open decisions, shared by the bell and the dashboard.
export function needs(d) {
  const row = (ic, tone, title, sub, to) => h('li', null, h('a', { href: href(to) }, h('span', { class: `dot ${tone}` }, icon(ic)), h('span', null, h('strong', null, title), h('small', null, sub)), icon('right', 'go')));
  return [
    ...d.unclear.map((a) => row('warn', 'amber', a.kind === 'email' ? 'Check whether an email was sent' : 'Record how an application went', a.job_title || '', `/drafts/${a.draft_id}`)),
    ...d.threads.map((t) => row('mail', t.link_state === 'review' ? 'amber' : 'blue', t.link_state === 'review' ? 'Match a message to a job' : t.stage === 'interview' ? 'Reply about an interview' : 'New message', [t.employer || t.counterpart.replace(/<.*>/, '').trim(), t.subject].filter(Boolean).join(' · '), `/inbox/${t.id}`)),
    ...d.tasks.map((t) => row('clock', 'amber', t.title, [`Due ${dayText(t.due_on)}`, t.job_title].filter(Boolean).join(' · '), t.job_id ? `/jobs/${t.job_id}` : '/applications')),
    ...d.drafts.map((j) => row('edit', 'purple', 'Review an application', `${j.title}${j.employer ? ` · ${j.employer}` : ''}`, `/jobs/${j.id}`)),
  ];
}

async function signIn(message = '') {
  store.state = null; main = null; turn++;
  const s = await fetch('/api/session').then((r) => r.json()).catch(() => ({}));
  const why = { not_owner: 'That account is not the owner of this portal.', failed: 'Sign-in did not finish. Try again.' }[params().get('sign_in')] || message;
  const pw = input('password', '', { type: 'password', autocomplete: 'current-password', required: true }), err = h('p', { class: 'form-error', role: 'alert' }, why);
  document.querySelectorAll('dialog').forEach((d) => d.close());
  swap(app, h('main', { class: 'signin' }, h('div', { class: 'logo big' }, h('img', { src: '/logo.svg', alt: '', width: 44, height: 36 }), h('span', null, 'Waypoint')), h('h1', null, 'Sign in'), h('p', null, 'Your private job search. There is one account.'),
    s.oidc && h('a', { class: 'btn primary block', href: '/auth/login' }, 'Continue with vyaswanth.me ID'),
    h('form', { onsubmit: async (e) => { e.preventDefault(); err.textContent = ''; try { await post('/sign-in', { password: pw.value }); if (params().get('sign_in')) history.replaceState(null, '', '/'); app.replaceChildren(); await render(true); } catch (x) { err.textContent = x.message; pw.select(); } } }, field('Password', pw), err, h('button', { class: `btn block ${s.oidc ? '' : 'primary'}` }, 'Sign in'))));
  pw.focus();
}
const session = await fetch('/api/session').then((r) => r.json()).catch(() => null);
if (!session) swap(app, h('p', { class: 'boot' }, 'Waypoint is not reachable. Check your connection and reload.'));
else if (session.signed_in) render(true).catch((e) => toast(e.message, 'bad')); else signIn();
