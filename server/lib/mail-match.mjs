// Which job does a thread belong to? Only an exact job reference or a reply to a sent message links by itself.
// Anything weaker waits for the owner.
import { employerKey, titleKey } from './canonical.mjs';
import { address } from './gmail.mjs';

const SHARED = /(^|\.)(gmail|googlemail|outlook|hotmail|yahoo|icloud|proton|greenhouse|greenhouse-mail|lever|hire\.lever|ashbyhq|myworkday|workday|smartrecruiters|icims|linkedin|indeed|jobvite|workablemail|successfactors)\.(com|me|io|co|eu)$/i;
export function matchThread(messages, jobs) {
  const text = ` ${messages.map((m) => `${m.subject} ${m.excerpt}`).join(' ')} `, inbound = messages.filter((m) => m.direction === 'in');
  const byRef = jobs.filter((j) => (j.refs || []).some((r) => r.length >= 6 && new RegExp(`(?<![\\w-])${r.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}(?![\\w-])`, 'i').test(text)));
  if (byRef.length === 1) return { state: 'linked', job_id: byRef[0].id, reason: 'The message carries this posting’s reference.', candidates: [] };
  const low = ` ${titleKey(text)} `;
  const domains = inbound.map((m) => address(m.sender).split('@')[1] || '').filter((d) => d && !SHARED.test(d)).map((d) => employerKey(d.split('.').slice(0, -1).join(' ')).replaceAll(' ', ''));
  const names = inbound.map((m) => employerKey(m.sender.replace(/<.*>/, '')));
  const near = jobs.map((j) => {
    const e = employerKey(j.employer);
    if (e.length < 3) return null;
    const employer = domains.some((d) => d === e.replaceAll(' ', '')) || names.some((n) => ` ${n} `.includes(` ${e} `)) || low.includes(` ${e} `);
    return employer ? { id: j.id, w: 1 + (low.includes(` ${titleKey(j.title)} `) ? 2 : 0) + (['applied', 'interview', 'offer'].includes(j.stage) ? 1 : 0) } : null;
  }).filter(Boolean).sort((a, b) => b.w - a.w);
  return { state: 'review', job_id: null, reason: near.length ? 'The employer matches, but the message does not name the posting.' : 'No job on file matches this message.', candidates: near.slice(0, 5).map((n) => n.id) };
}
