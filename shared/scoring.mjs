// The fit score: a fixed rule, so the same inputs always give the same number. It sorts; it does not predict hiring.
//   Skills 50       an equal share for each listed skill (five skills: ten points each) backed by a selected role
//   Career path 25  the job title matches one of the profile's target titles
//   Work 25         round(25 × work months / required months), capped at 25; internships are not counted
// A part the listing says nothing about is left out and the rest is scaled to 100, and the result says so.

const month = (d) => { const [y, m] = String(d).split('-').map(Number); return y * 12 + (m - 1); };
const spans = (list, today) => list.filter((e) => e.starts_on).map((e) => [month(e.starts_on), e.ends_on ? month(e.ends_on) : month(today)]).filter(([a, b]) => b >= a);

// Months covered by the entries, start and end month included. Two jobs in the same month count once.
export function monthsOf(entries, today = new Date().toISOString().slice(0, 10)) {
  let total = 0, end = -Infinity;
  for (const [a, b] of spans(entries, today).sort((x, y) => x[0] - y[0])) {
    if (b <= end) continue;
    total += b - Math.max(a, end + 1) + 1;
    end = b;
  }
  return total;
}
export const workMonths = (evidence, today) => monthsOf(evidence.filter((e) => e.kind === 'work'), today);
export const internshipMonths = (evidence, today) => monthsOf(evidence.filter((e) => e.kind === 'internship'), today);
export function duration(months) {
  const y = Math.floor(months / 12), m = months % 12;
  return [y && `${y} ${y === 1 ? 'year' : 'years'}`, (m || !y) && `${m} ${m === 1 ? 'month' : 'months'}`].filter(Boolean).join(' ');
}

const SAME = [['javascript', 'js', 'ecmascript'], ['typescript', 'ts'], ['postgresql', 'postgres'], ['kubernetes', 'k8s'], ['node.js', 'node', 'nodejs'], ['react', 'react.js', 'reactjs'],
  ['angular', 'angularjs', 'angular.js'], ['vue', 'vue.js', 'vuejs'], ['spring boot', 'springboot'], ['rest apis', 'rest', 'rest api', 'restful', 'restful apis', 'restful services'], ['ci/cd', 'cicd', 'ci cd'],
  ['aws', 'amazon web services'], ['google cloud', 'gcp', 'google cloud platform'], ['azure', 'microsoft azure'], ['power bi', 'powerbi'], ['excel', 'microsoft excel', 'ms excel'], ['go', 'golang'], ['machine learning', 'ml'], ['c#', '.net', 'c# .net']];
const canon = new Map(SAME.flatMap((g) => g.map((s) => [s, g[0]])));
export const skillKey = (s) => { const k = String(s).toLowerCase().replace(/\s+/g, ' ').trim(); return canon.get(k) || k; };

const words = (s) => ` ${String(s).toLowerCase().replace(/[^\p{L}\p{N}+#.]+/gu, ' ').trim()} `;
export const titleMatch = (title, targets) => targets.find((t) => t.trim() && words(title).includes(words(t))) || null;

export function scoreJob(job, profile, evidence, today) {
  const listed = [...new Map((job.skills || []).map((s) => [skillKey(s), s])).values()];
  const skills = listed.map((skill) => ({
    skill,
    evidence: evidence.filter((e) => (e.skills || []).some((s) => skillKey(s) === skillKey(skill))).map((e) => e.id),
  }));
  const have = skills.filter((s) => s.evidence.length).length;
  const months = workMonths(evidence, today);
  const matched = titleMatch(job.title, profile.titles || []);
  const parts = {
    skills: listed.length ? { of: 50, points: Math.round((50 * have) / listed.length), skills } : null,
    path: (profile.titles || []).length ? { of: 25, points: matched ? 25 : 0, matched } : null,
    work: job.required_months == null ? null : {
      of: 25, required: job.required_months, months, internship: internshipMonths(evidence, today),
      points: job.required_months ? Math.min(25, Math.round((25 * months) / job.required_months)) : 25,
    },
  };
  const used = Object.values(parts).filter(Boolean);
  const of = used.reduce((n, p) => n + p.of, 0);
  const missing = [!parts.skills && 'skills', !parts.path && 'target titles', !parts.work && 'required experience'].filter(Boolean);
  // One part alone says too little to rank a job by.
  const total = of >= 50 && used.length > 1 ? Math.round((100 * used.reduce((n, p) => n + p.points, 0)) / of) : null;
  return { total, band: band(total), parts, missing, months };
}
const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
export const monthYear = (iso) => (iso ? `${MONTHS[Number(iso.slice(5, 7)) - 1]} ${iso.slice(0, 4)}` : 'now');
export const band = (total) => (total == null ? 'unknown' : total >= 95 ? 'strong' : total >= 80 ? 'good' : 'review');
export const BANDS = { strong: 'Strong fit', good: 'Good fit', review: 'Needs review', unknown: 'Not enough detail' };

export const eligible = (profile, country) => !profile.archived && (!(profile.countries || []).length || !country || profile.countries.includes(country));

// The profile a job opens with: the country's preferred one, otherwise the highest score.
export function bestProfile(job, profiles, evidenceOf, preferredId, today) {
  const scored = profiles.filter((p) => eligible(p, job.country)).map((p) => ({ profile_id: p.id, ...scoreJob(job, p, evidenceOf(p), today) }));
  scored.sort((a, b) => (b.total ?? -1) - (a.total ?? -1));
  const preferred = scored.find((s) => s.profile_id === preferredId);
  return { best: preferred || scored[0] || null, all: scored };
}

// Sponsorship stays outside the score. A clash with the owner's own status is shown as a warning.
export function sponsorshipWarning(job, country) {
  if (job.sponsorship === 'unavailable' && country?.work_status === 'needs_sponsorship') return 'You need sponsorship here and this listing excludes it.';
  if (job.sponsorship === 'unavailable' && (!country || country.work_status === 'unknown')) return 'This listing excludes sponsorship and your work status here is unknown.';
  if (job.sponsorship === 'unavailable' && country.work_status === 'authorized_limited') return 'This listing excludes sponsorship. Check how long your current permission lasts.';
  return null;
}
