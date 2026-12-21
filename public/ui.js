// Small DOM helpers. Text is always set as text, so nothing from a listing or an email can become markup.
const SVG = 'http://www.w3.org/2000/svg';
export function h(tag, props, ...kids) {
  const el = document.createElement(tag);
  for (const [k, v] of Object.entries(props || {})) {
    if (v == null || v === false) continue;
    if (k.startsWith('on')) el.addEventListener(k.slice(2), v);
    else if (k === 'class') el.className = v;
    else if (k === 'value') el.value = v;
    else if (k === 'data') Object.assign(el.dataset, v);
    else if (['checked', 'disabled', 'selected', 'open', 'hidden', 'required', 'readOnly', 'multiple'].includes(k)) el[k] = Boolean(v);
    else el.setAttribute(k, v === true ? '' : v);
  }
  add(el, kids);
  if (tag === 'select' && props?.value != null) el.value = props.value;
  return el;
}
export function add(el, kids) { for (const k of [kids].flat(Infinity)) if (k != null && k !== false && k !== '') el.append(k instanceof Node ? k : String(k)); return el; }
export const swap = (el, ...kids) => { el.replaceChildren(); return add(el, kids); };

const ICONS = {
  menu: 'M4 6h16M4 12h16M4 18h16', dashboard: 'M3 3h7v9H3zM14 3h7v5h-7zM14 12h7v9h-7zM3 16h7v5H3z', search: 'M11 19a8 8 0 1 0 0-16 8 8 0 0 0 0 16zM21 21l-4.3-4.3', bookmark: 'M19 21l-7-4-7 4V5a2 2 0 0 1 2-2h10a2 2 0 0 1 2 2z',
  applications: 'M9 3h6v4H9zM15 5h3a1 1 0 0 1 1 1v14a1 1 0 0 1-1 1H6a1 1 0 0 1-1-1V6a1 1 0 0 1 1-1h3M9 12h6M9 16h4', mail: 'M3 5h18v14H3zM3 7l9 6 9-6', profile: 'M12 12a4 4 0 1 0 0-8 4 4 0 0 0 0 8zM4 21a8 8 0 0 1 16 0',
  visa: 'M12 21a9 9 0 1 0 0-18 9 9 0 0 0 0 18zM3 12h18M12 3c2.5 2.6 3.7 5.6 3.7 9s-1.2 6.4-3.7 9c-2.5-2.6-3.7-5.6-3.7-9S9.500 5.600 12 3z', plug: 'M9 3v5M15 3v5M6 8h12v3a6 6 0 0 1-12 0zM12 17v4', plus: 'M12 5v14M5 12h14', bell: 'M6 9a6 6 0 0 1 12 0c0 6 2 7 2 7H4s2-1 2-7M10 20a2.200 2.200 0 0 0 4 0',
  gear: 'M4 7h9M17 7h3M4 17h3M11 17h9M15 9.500a2.500 2.500 0 1 0 0-5 2.500 2.500 0 0 0 0 5zM9 19.500a2.500 2.500 0 1 0 0-5 2.500 2.500 0 0 0 0 5z', check: 'M5 12.500l4.500 4.500L19 7.500', x: 'M6 6l12 12M18 6L6 18', out: 'M14 4h6v6M20 4l-9 9M18 14v5a1 1 0 0 1-1 1H5a1 1 0 0 1-1-1V7a1 1 0 0 1 1-1h5', refresh: 'M20 11a8 8 0 0 0-14.300-4L3 10M3 4v6h6M4 13a8 8 0 0 0 14.300 4L21 14M21 20v-6h-6',
  edit: 'M4 20h4L19 9l-4-4L4 16zM13 7l4 4', trash: 'M4 7h16M9 7V4h6v3M6 7l1 13h10l1-13M10 11v5M14 11v5', clock: 'M12 21a9 9 0 1 0 0-18 9 9 0 0 0 0 18zM12 7v5l3 2', right: 'M9 6l6 6-6 6', left: 'M15 6l-6 6 6 6', warn: 'M12 4l9 16H3zM12 10v4M12 17v.01', hide: 'M3 3l18 18M10.500 6.200A9.800 9.800 0 0 1 12 6c5 0 8.500 4 9.500 6a13 13 0 0 1-2.900 3.600M6.500 7.800A13.500 13.500 0 0 0 2.500 12c1 2 4.500 6 9.500 6a9.500 9.500 0 0 0 4-.9M10 10a2.900 2.900 0 0 0 4 4',
  file: 'M6 3h8l4 4v14H6zM14 3v4h4M9 13h6M9 17h6', link: 'M10 14a4 4 0 0 0 5.700 0l3-3A4 4 0 0 0 13 5.300l-1 1M14 10a4 4 0 0 0-5.700 0l-3 3A4 4 0 0 0 11 18.700l1-1', copy: 'M9 9h11v11H9zM5 15H4V4h11v1', compare: 'M7 4v16M7 4L4 7M7 4l3 3M17 20V4M17 20l-3-3M17 20l3-3', signout: 'M10 4H5v16h5M15 8l4 4-4 4M19 12H9', print: 'M7 8V3h10v5M7 17H4V9h16v8h-3M7 14h10v7H7z', shield: 'M12 3l7 3v5c0 4.500-3 8-7 10-4-2-7-5.500-7-10V6z',
};
export function icon(name, cls = '') {
  const s = document.createElementNS(SVG, 'svg'), p = document.createElementNS(SVG, 'path');
  s.setAttribute('viewBox', '0 0 24 24'); s.setAttribute('class', `icon ${cls}`.trim()); s.setAttribute('aria-hidden', 'true');
  p.setAttribute('d', ICONS[name] || ''); s.append(p);
  return s;
}

export const button = (label, onclick, { kind = '', ic, ...props } = {}) => {
  const b = h('button', { type: 'button', class: `btn ${kind}`.trim(), ...props }, ic && icon(ic), h('span', null, label));
  // A button that starts something shows it is working and cannot be pressed twice.
  b.addEventListener('click', async (e) => {
    if (b.getAttribute('aria-busy')) return;
    document.querySelectorAll('.toast.bad').forEach((t) => t.remove());
    const r = onclick?.(e);
    if (!(r instanceof Promise)) return;
    b.setAttribute('aria-busy', 'true'); b.disabled = true;
    try { await r; } catch (err) { toast(err.message, 'bad'); } finally { b.removeAttribute('aria-busy'); b.disabled = false; }
  });
  return b;
};
export const linkBtn = (label, href, { kind = '', ic, external } = {}) => h('a', { class: `btn ${kind}`.trim(), href, ...(external ? { target: '_blank', rel: 'noopener noreferrer' } : {}) }, ic && icon(ic), h('span', null, label));
export const external = (label, href) => (/^https?:\/\//i.test(href || '') ? h('a', { href, target: '_blank', rel: 'noopener noreferrer', class: 'ext' }, label, icon('out')) : h('span', null, label));
export const tag = (label, tone = '') => h('span', { class: `tag ${tone}`.trim() }, label);
export const note = (tone, ...kids) => h('div', { class: `note ${tone}` }, icon(tone === 'warn' ? 'warn' : tone === 'good' ? 'check' : 'clock'), h('div', null, kids));
export const empty = (title, text, ...actions) => h('div', { class: 'empty' }, h('h3', null, title), h('p', null, text), actions.length ? h('div', { class: 'row' }, actions) : null);
let fid = 0;
export function field(label, control, hint) {
  const id = `f${++fid}`; const inner = control.matches('input,select,textarea') ? control : control.querySelector('input,select,textarea');
  if (inner) { inner.id ||= id; if (hint) inner.setAttribute('aria-describedby', `${id}h`); }
  return h('div', { class: 'field' }, h('label', { for: inner?.id }, label), control, hint && h('p', { class: 'hint', id: `${id}h` }, hint));
}
export const input = (name, value = '', props = {}) => h('input', { name, value: value ?? '', autocomplete: 'off', ...props });
export const area = (name, value = '', props = {}) => h('textarea', { name, rows: 4, value: value ?? '', ...props });
export const select = (name, options, value, props = {}) => h('select', { name, ...props, value: value ?? '' }, options.map(([v, l]) => h('option', { value: v }, l)));
export const checkbox = (name, label, checked, props = {}) => h('label', { class: 'check' }, h('input', { type: 'checkbox', name, checked, ...props }), h('span', null, label));
export const values = (form) => { const v = {}; for (const el of form.elements) if (el.name) v[el.name] = el.type === 'checkbox' ? el.checked : el.value; return v; };

export function toast(text, tone = '', action) {
  const t = h('div', { class: `toast ${tone}`, role: tone === 'bad' ? 'alert' : null }, h('span', null, text), action && h('button', { type: 'button', onclick: () => { t.remove(); action[1](); } }, action[0]));
  // An open dialog covers the rest of the page, so its messages are shown inside it.
  const d = [...document.querySelectorAll('dialog[open]')].at(-1);
  let at = document.getElementById('toasts');
  if (d) { at = d.querySelector('.toasts') || h('div', { class: 'toasts' }); d.append(at); }
  at.append(t);
  setTimeout(() => t.remove(), tone === 'bad' ? 9000 : 5000);
}
// The native dialog: focus stays inside, Esc closes it, the page behind is inert.
export function dialog(title, build, { wide } = {}) {
  const d = h('dialog', { class: wide ? 'wide' : '', 'aria-label': title }), close = () => d.close();
  const body = h('div', { class: 'dialog-body' });
  add(d, [h('header', null, h('h2', null, title), h('button', { type: 'button', class: 'icon-btn', 'aria-label': 'Close', onclick: close }, icon('x'))), body]);
  d.addEventListener('close', () => d.remove());
  d.addEventListener('mousedown', (e) => { if (e.target === d) close(); });
  document.body.append(d);
  add(body, build(close, body));
  d.showModal();
  return close;
}
export const confirmBox = (title, text, label, fn, kind = 'danger') => dialog(title, (close) => [h('p', null, text), h('div', { class: 'actions' }, button('Cancel', close), button(label, async () => { await fn(); close(); }, { kind }))]);

const DAY = 86400000, today0 = () => { const d = new Date(); d.setHours(0, 0, 0, 0); return d; };
export const parseDay = (s) => { const [y, m, d] = String(s).slice(0, 10).split('-').map(Number); return new Date(y, m - 1, d); };
export function dayText(s) {
  if (!s) return '';
  const d = String(s).length === 10 ? parseDay(s) : new Date(s), n = Math.round((new Date(d).setHours(0, 0, 0, 0) - today0()) / DAY);
  if (n === 0) return 'today'; if (n === -1) return 'yesterday'; if (n === 1) return 'tomorrow';
  return d.toLocaleDateString('en', { day: 'numeric', month: 'short', ...(d.getFullYear() !== new Date().getFullYear() ? { year: 'numeric' } : {}) });
}
export const timeText = (s) => new Date(s).toLocaleString('en', { day: 'numeric', month: 'short', hour: 'numeric', minute: '2-digit' });
export const monthText = (s) => (s ? parseDay(s).toLocaleDateString('en', { month: 'short', year: 'numeric' }) : 'now');
export const plural = (n, one, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;
export const copy = async (text) => { await navigator.clipboard.writeText(text); toast('Copied'); };
