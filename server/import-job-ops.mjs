// Reads the export from scripts/import-job-ops.sh on stdin. Work history arrives unconfirmed: the owner checks each role
// once before it can be used in an application. Work authorization is never carried over or guessed.
import { createDb } from './lib/db.mjs';
import { saveJob, event } from './lib/jobs.mjs';
import { htmlToText, skillsIn } from './lib/extract.mjs';
import { employerKey, titleKey } from './lib/canonical.mjs';
import { monthYear } from '../shared/scoring.mjs';
import { countryFromLocation } from '../shared/countries.mjs';

const MONTHS = ['jan', 'feb', 'mar', 'apr', 'may', 'jun', 'jul', 'aug', 'sep', 'oct', 'nov', 'dec'];
export function parsePeriod(s) {
  const at = [...String(s).matchAll(/([A-Za-z]{3})[a-z]*\.?\s+(\d{4})/g)].map((m) => [MONTHS.indexOf(m[1].toLowerCase()), m[2]]).filter(([m]) => m >= 0).map(([m, y]) => `${y}-${String(m + 1).padStart(2, '0')}-01`);
  const now = /present|till date|to date|current|now\b|ongoing/i.test(s);
  if (!at.length || (at.length === 1 && !now)) return { starts_on: at[0] || null, ends_on: null, unclear: true };
  return { starts_on: at[0], ends_on: now ? null : at[1], unclear: Boolean(at[1] && at[1] < at[0]) };
}
const day = (v) => { if (!v) return null; const d = new Date(typeof v === 'number' ? v * 1000 : v); return Number.isNaN(+d) ? null : d; };
const iso = (v) => day(v)?.toISOString().slice(0, 10) || null;
const span = (p) => `${p.starts_on ? monthYear(p.starts_on) : '?'} to ${monthYear(p.ends_on)}`;

export function readHistory(workspaces) {
  const roles = [], profiles = [];
  for (const w of workspaces.filter((x) => x.resume)) {
    const items = w.resume.sections?.experience?.items || [], listed = (w.resume.sections?.skills?.items || []).flatMap((s) => s.keywords?.length ? s.keywords : [s.name]).filter(Boolean), used = new Set(), picked = [];
    for (const i of items) {
      const period = parsePeriod(i.period), proof = htmlToText(i.description || ''), low = proof.toLowerCase();
      const skills = [...new Set([...skillsIn(proof), ...listed.filter((k) => k.length > 2 && low.includes(k.toLowerCase()))])].slice(0, 40);
      const same = roles.filter((r) => !used.has(r) && r.from !== w.name && employerKey(r.employer) === employerKey(i.company) && titleKey(r.role) === titleKey(i.position));
      let role = same.find((r) => r.starts_on === period.starts_on) || same[0];
      if (role) {
        if (role.starts_on !== period.starts_on || role.ends_on !== period.ends_on) role.notes.push(`Your résumés disagree on the dates. “${role.from}” says ${span(role)}; “${w.name}” says ${span(period)}.`);
        role.skills = [...new Set([...role.skills, ...skills])];
      } else {
        role = { from: w.name, employer: i.company.trim(), role: i.position.trim(), kind: /\bintern(ship)?\b|working student|werkstudent/i.test(i.position) ? 'internship' : 'work', location: i.location || '', starts_on: period.starts_on, ends_on: period.ends_on, skills, proof, notes: period.unclear ? [`The dates on the résumé could not be read: “${i.period}”.`] : [] };
        roles.push(role);
      }
      used.add(role);
      if (!i.hidden) picked.push(role);
    }
    const titles = [...(JSON.parse(w.terms || '[]')), ...items.filter((i) => !i.hidden).map((i) => i.position.replace(/\b(jr|sr)\.?\s*|\bintern\b/gi, '').trim())];
    profiles.push({ name: `${w.name} résumé`, titles: [...new Map(titles.map((t) => [t.toLowerCase(), t])).values()].slice(0, 12), summary: htmlToText(w.resume.summary?.content || ''), skills: [...new Set(listed)].slice(0, 60), country: countryFromLocation(w.name), roles: picked });
  }
  // Jobs that cover the same months in different résumés are worth a second look before either is used.
  const months = (r) => [r.starts_on, r.ends_on || '9999-12-01'];
  for (const r of roles) for (const o of roles) if (r !== o && r.from !== o.from && r.starts_on && o.starts_on && months(r)[0] < months(o)[1] && months(o)[0] < months(r)[1]) r.notes.push(`Overlaps with ${o.role} at ${o.employer} (${span(o)}), which is on a different résumé.`);
  return { roles, profiles };
}

export function readStage(j, events) {
  if (j.outcome || j.closed_at) return 'closed';
  const last = events.filter((e) => e.application_id === j.id).at(-1)?.to_stage;
  if (last === 'offer') return 'offer';
  if (last === 'closed') return 'closed';
  if (last && last !== 'applied') return 'interview';
  return j.status === 'applied' || j.status === 'in_progress' ? 'applied' : 'new';
}

const ORDER = ['new', 'applied', 'interview', 'offer', 'closed'];
export async function importJobOps(db, workspaces) {
  const count = { roles: 0, profiles: 0, countries: 0, jobs: 0, merged: 0, already: 0, hidden: 0, failed: 0 };
  const { roles, profiles } = readHistory(workspaces);
  if (!(await db.one('select 1 from app.evidence limit 1'))) {
    await db.tx(async (t) => {
      for (const r of roles) {
        r.id = (await t.one('insert into app.evidence (employer, role, kind, starts_on, ends_on, location, skills, proof, review_note, origin) values ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10) returning id',
          [r.employer, r.role, r.kind, r.starts_on, r.ends_on, r.location, r.skills, r.proof, [...new Set(r.notes)].join('\n'), `job-ops: ${r.from}`])).id;
        count.roles++;
      }
      for (const p of profiles) {
        const { id } = await t.one('insert into app.profiles (name, titles, summary, skills, countries) values ($1,$2,$3,$4,$5) returning id', [p.name, p.titles, p.summary, p.skills, p.country ? [p.country] : []]);
        for (const [i, r] of p.roles.entries()) await t.q('insert into app.profile_evidence (profile_id, evidence_id, position) values ($1,$2,$3)', [id, r.id, i]);
        count.profiles++;
      }
    });
  }
  for (const w of workspaces) {
    const home = countryFromLocation(w.name);
    if (home) count.countries += await db.run('insert into app.countries (code, position) values ($1, (select coalesce(max(position), 0) + 1 from app.countries)) on conflict do nothing', [home]);
    for (const j of w.jobs) {
      try {
        const known = await db.one('select 1 from app.events where kind = \'imported\' and detail->>\'id\' = $1', [j.id]);
        const mode = j.is_remote ? 'Remote' : j.work_from_home_type ? j.work_from_home_type : '';
        const location = String(j.location || ''), stage = readStage(j, w.events), found = {
          title: j.title, employer: j.employer || '', location: mode && !new RegExp(mode, 'i').test(location) ? [location, mode].filter(Boolean).join(' · ') : location, country: countryFromLocation(location) || home, description: htmlToText(j.job_description || ''),
          urls: [j.job_url_direct, j.application_link, j.job_url].filter(Boolean), posted_on: iso(j.date_posted), closes_on: iso(j.deadline), salary: j.salary || '', label: j.source,
        };
        if (known) { count.already++; continue; }
        const steps = w.events.filter((e) => e.application_id === j.id), seen = day(j.discovered_at) || new Date();
        const moved = [seen, day(j.applied_at), day(j.closed_at), ...steps.map((e) => day(e.occurred_at))].filter(Boolean).sort((a, b) => b - a)[0];
        const r = await saveJob(db, found, { origin: `job-ops:${j.id}`, stage, extra: { dismissed: j.status === 'skipped', retrieved_at: seen, created_at: seen, updated_at: moved, notes: w.notes.filter((n) => n.job_id === j.id).map((n) => htmlToText(n.content)).join('\n\n').slice(0, 10000) } });
        if (r.added) { count.jobs++; if (j.status === 'skipped') count.hidden++; } else {
          // A second copy: keep whichever got further, and do not let a hidden copy hide a wanted one.
          count.merged++;
          await db.q('update app.jobs set created_at = least(created_at, $2), retrieved_at = least(retrieved_at, $2), updated_at = $3 where id = $1', [r.id, seen, moved]);
          const now = await db.one('select stage, dismissed from app.jobs where id = $1', [r.id]);
          if (ORDER.indexOf(stage) > ORDER.indexOf(now.stage)) await db.q('update app.jobs set stage = $2 where id = $1', [r.id, stage]);
          if (now.dismissed && j.status !== 'skipped') { await db.q('update app.jobs set dismissed = false where id = $1', [r.id]); count.hidden--; }
        }
        for (const e of steps) await db.q('insert into app.events (job_id, kind, detail, at) values ($1, $2, $3, $4)', [r.id, 'earlier_stage', JSON.stringify({ to: e.to_stage, outcome: e.outcome || undefined }), day(e.occurred_at)]);
        if (['applied', 'interview', 'offer', 'closed'].includes(stage) && j.applied_at) await db.q('insert into app.events (job_id, kind, detail, at) values ($1, $2, $3, $4)', [r.id, 'stage', JSON.stringify({ to: 'applied', by: 'job-ops' }), day(j.applied_at)]);
        if (stage !== 'closed') for (const t of w.tasks.filter((x) => x.application_id === j.id && !x.is_completed)) await db.q('insert into app.tasks (job_id, title, due_on) values ($1, $2, $3)', [r.id, t.title, iso(t.due_date) || iso(new Date())]);
        await event(db, r.id, 'imported', { from: 'job-ops', id: j.id, workspace: w.name });
      } catch (e) { count.failed++; console.error(`Skipped one job: ${e.message}`); }
    }
  }
  return count;
}

if (process.argv[1] === new URL(import.meta.url).pathname) {
  let raw = '';
  for await (const c of process.stdin) raw += c;
  const data = JSON.parse(raw);
  if (process.argv.includes('--dry-run')) {
    const { roles, profiles } = readHistory(data);
    for (const r of roles) console.log(`${r.role} · ${r.employer} · ${span(r)}${r.notes.length ? `\n    ${r.notes.join('\n    ')}` : ''}`);
    console.log(`${profiles.length} profiles, ${data.reduce((n, w) => n + w.jobs.length, 0)} jobs in ${data.map((w) => w.name).join(', ')}`);
  } else {
    const db = createDb();
    console.log(JSON.stringify(await importJobOps(db, data)));
    await db.end();
  }
}
