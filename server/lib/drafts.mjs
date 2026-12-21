// Application and email drafts: how they are built from stored facts, versioned, fingerprinted and checked.
import { monthYear } from '../../shared/scoring.mjs';
import crypto from 'node:crypto';
import { skillKey, duration, workMonths, internshipMonths } from '../../shared/scoring.mjs';
import { skillsIn } from './extract.mjs';

const stable = (v) => (Array.isArray(v) ? `[${v.map(stable).join(',')}]` : v && typeof v === 'object'
  ? `{${Object.keys(v).sort().filter((k) => v[k] !== undefined).map((k) => `${JSON.stringify(k)}:${stable(v[k])}`).join(',')}}` : JSON.stringify(v ?? null));
// The fingerprint covers the content and where it goes. An approval is for this fingerprint and nothing else.
export const fingerprint = (content, destination) => crypto.createHash('sha256').update(stable({ content, destination })).digest('hex');

export async function addVersion(t, draftId, content, destination, origin) {
  const d = await t.one('select * from app.drafts where id = $1 for update', [draftId]);
  if (!d) throw Object.assign(new Error('That draft no longer exists.'), { status: 404 });
  if (d.status !== 'open') throw Object.assign(new Error('That draft is finished. Start a new one.'), { status: 409 });
  const sha256 = fingerprint(content, destination);
  const version = d.current_version + 1;
  await t.q('insert into app.draft_versions (draft_id, version, content, destination, sha256, origin) values ($1, $2, $3, $4, $5, $6)', [draftId, version, JSON.stringify(content), destination, sha256, origin]);
  await t.q('update app.drafts set current_version = $2, updated_at = now() where id = $1', [draftId, version]);
  return { version, sha256 };
}

const dates = (e) => (e.starts_on ? `${monthYear(e.starts_on)} to ${monthYear(e.ends_on)}` : 'Dates not set');
export const experienceLine = (evidence, today) => {
  const w = workMonths(evidence, today), i = internshipMonths(evidence, today);
  return [`${duration(w)} of work`, i ? `${duration(i)} of internship` : ''].filter(Boolean).join(', ');
};

// Facts come from the confirmed history word for word. Legal declarations are left for the owner to answer.
export function applicationContent({ job, profile, evidence, countryLabel, ai, resumeFile }) {
  const wording = new Map((ai?.facts || []).map((f) => [f.evidence_id, f.text]));
  return {
    profile_name: profile.name, resume_file: resumeFile ? { id: resumeFile.id, filename: resumeFile.filename, sha256: resumeFile.sha256 } : null,
    summary: ai?.summary || profile.summary,
    facts: evidence.map((e) => ({ evidence_id: e.id, employer: e.employer, role: e.role, dates: dates(e), kind: e.kind, text: wording.get(e.id) || e.proof })),
    answers: [
      { q: `Why ${job.employer || 'this employer'}?`, a: '', legal: false },
      { q: `Are you authorized to work in ${countryLabel}?`, a: '', legal: true },
      { q: 'Will you need visa sponsorship now or in the future?', a: '', legal: true },
    ],
  };
}

const text = (v, n) => String(v ?? '').replace(/\0/g, '').slice(0, n).trim();
// The owner may reword and answer. Employer, role and dates always come from the stored history.
export function cleanApplication(input, previous) {
  const facts = new Map(previous.facts.map((f) => [f.evidence_id, f]));
  return {
    ...previous, summary: text(input.summary, 4000),
    facts: (input.facts || []).filter((f) => facts.has(f.evidence_id)).map((f) => ({ ...facts.get(f.evidence_id), text: text(f.text, 3000) })),
    answers: (input.answers || []).slice(0, 30).map((a) => ({ q: text(a.q, 500), a: text(a.a, 5000), legal: Boolean(a.legal) || LEGAL.test(a.q) })).filter((a) => a.q),
  };
}
const LEGAL = /authori[sz]ed to work|work (permit|authori[sz]ation)|sponsor|visa|citizen|clearance|convict|criminal|disabilit|veteran|gender|race|ethnic/i;

export const EMAIL = /^[^\s@<>,;:"()[\]\\]+@[^\s@<>,;:"()[\]\\]+\.[a-z]{2,}$/i;
export function cleanEmail(input) {
  const to = text(input.to, 254).toLowerCase(), subject = text(input.subject, 300).replace(/[\r\n]+/g, ' '), body = text(input.body, 20000).replace(/\r\n?/g, '\n');
  return { to, subject, body };
}
export const emailReady = (c) => (!EMAIL.test(c.to) ? 'Add one valid recipient address.' : !c.subject ? 'Add a subject.' : !c.body ? 'Write the message first.' : /\[[^\]\n]{2,60}\]/.test(c.body) ? 'Fill in the part in [brackets] first.' : null);

const TEMPLATES = {
  sponsorship: (x) => [`Question about ${x.title}`, `Hello,\n\nI am interested in the ${x.title} role${x.employer ? ` at ${x.employer}` : ''}. The listing does not say whether visa sponsorship is available. Could you tell me if it is for this position?\n\nThank you,\n${x.owner}`],
  follow_up: (x) => [`Following up: ${x.title}`, `Hello,\n\nI applied for the ${x.title} role${x.applied ? ` on ${x.applied}` : ''} and am still very interested. Is there any update on the next steps, or anything else you need from me?\n\nThank you,\n${x.owner}`],
  interview: (x) => [`Interview for ${x.title}`, `Hello,\n\nThank you for the invitation to interview for the ${x.title} role. [Confirm the date, time and time zone] works for me.\n\nPlease let me know who I will be speaking with and whether I should prepare anything.\n\nThank you,\n${x.owner}`],
  blank: (x) => [x.title, `Hello,\n\n\n\nThank you,\n${x.owner}`],
};
export const emailTemplate = (kind, x) => { const [subject, body] = (TEMPLATES[kind] || TEMPLATES.blank)(x); return { subject, body }; };

/* ---- Checking what Codex returned ---- */

const numbers = (s) => (String(s).match(/\d[\d,.]*/g) || []).map((n) => n.replace(/[,.]+$/, '').replaceAll(',', ''));
const sentences = (s) => String(s || '').split(/(?<=[.!?])\s+/).map((x) => x.trim()).filter(Boolean);
// A sentence stays only if every number and every named skill in it is in the source facts.
export function supported(sentence, sourceText, skillKeys) {
  const nums = new Set(numbers(sourceText));
  const badNumber = numbers(sentence).find((n) => !nums.has(n));
  if (badNumber) return `“${badNumber}” is not in your history`;
  const badSkill = skillsIn(sentence).find((s) => !skillKeys.has(skillKey(s)));
  return badSkill ? `${badSkill} is not backed by the selected roles` : null;
}

export function checkComparison(raw, { job, profile, evidence, today }) {
  const byId = new Map(evidence.map((e) => [e.id, e]));
  const dropped = [];
  const keysOf = (list) => new Set(list.flatMap((e) => [...(e.skills || []), ...skillsIn(`${e.role} ${e.proof}`)]).map(skillKey));
  const source = (list) => list.map((e) => `${e.role} ${e.employer} ${e.proof} ${dates(e)}`).join(' ');
  const w = workMonths(evidence, today);
  const wholeSource = `${source(evidence)} ${profile.summary} ${w} ${Math.floor(w / 12)} ${duration(w)}`;
  const allKeys = new Set([...keysOf(evidence), ...skillsIn(profile.summary).map(skillKey)]);
  const keep = (s, src, keys, where) => sentences(s).filter((x) => { const why = supported(x, src, keys); if (why) dropped.push({ where, text: x.slice(0, 400), why }); return !why; }).join(' ');

  const listed = new Map((job.skills || []).map((s) => [skillKey(s), s]));
  const skills = (raw.skills || []).slice(0, 20).map((s) => {
    const name = listed.get(skillKey(s.skill));
    const ids = [...new Set(s.evidence_ids || [])].filter((id) => byId.has(id) && keysOf([byId.get(id)]).has(skillKey(s.skill)));
    if (name && (s.evidence_ids || []).length && !ids.length) dropped.push({ where: 'skills', text: name, why: 'the role it pointed to does not show this skill' });
    return name ? { skill: name, evidence_ids: ids, note: text(s.note, 300) } : null;
  }).filter(Boolean);
  const facts = (raw.facts || []).filter((f) => byId.has(f.evidence_id)).map((f) => {
    const e = byId.get(f.evidence_id);
    return { evidence_id: e.id, text: keep(text(f.text, 2000), source([e]), keysOf([e]), `${e.role}, ${e.employer}`) };
  }).filter((f) => f.text);
  return {
    explanation: text(raw.explanation, 1200), skills, gaps: (raw.gaps || []).slice(0, 8).map((g) => text(g, 300)).filter(Boolean),
    summary: keep(text(raw.summary, 1500), wholeSource, allKeys, 'summary'), facts, dropped: dropped.slice(0, 20),
  };
}
