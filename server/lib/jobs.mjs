// Puts a found opening on file. A known opening is updated in place; it never loses its stage, bookmark or edits.
import { canonicalUrl, sourceKey, employerKey, titleKey, isBoard } from './canonical.mjs';
import { countryFromLocation } from '../../shared/countries.mjs';
import { readListing } from './extract.mjs';

export const event = (t, jobId, kind, detail = {}) => t.q('insert into app.events (job_id, kind, detail) values ($1, $2, $3)', [jobId, kind, JSON.stringify(detail)]);

const words = (s) => String(s).replace(/\s+/g, ' ').trim().toLowerCase();
const clip = (s, n) => String(s ?? '').replace(/\0/g, '').slice(0, n);
export async function addSource(t, jobId, url, label = '') {
  const c = canonicalUrl(url);
  if (!c) return;
  await t.q(`insert into app.job_sources (job_id, url, canonical_url, source_key, label) values ($1, $2, $3, $4, $5)
    on conflict do nothing`, [jobId, clip(url, 2000), c, sourceKey(url), clip(label, 120)]);
  await t.q('update app.job_sources set last_seen = now() where canonical_url = $1 or source_key = $2', [c, sourceKey(url)]);
}

// found: { title, employer, country?, location, description, apply_url, urls: [], posted_on, closes_on, salary, opening, opening_note }
export async function saveJob(db, found, { origin, searchId = null, stage = 'new', extra = {} }) {
  const urls = [...new Set([found.apply_url, ...(found.urls || [])].filter((u) => canonicalUrl(u)))];
  const title = clip(found.title, 300).trim(), employer = clip(found.employer, 200).trim(), location = clip(found.location, 300).trim();
  if (!title) throw Object.assign(new Error('The listing has no title.'), { status: 422 });
  const description = clip(found.description, 60000);
  const read = readListing({ title, description, location });
  const country = found.country || countryFromLocation(location);

  return db.tx(async (t) => {
    // One writer at a time, so two finds of the same opening cannot both insert it.
    await t.q('select pg_advisory_xact_lock(7201)');
    let known = urls.length ? await t.one(`select j.* from app.job_sources s join app.jobs j on j.id = s.job_id
      where s.canonical_url = any($1) or s.source_key = any($2) limit 1`, [urls.map(canonicalUrl), urls.map(sourceKey).filter(Boolean)]) : null;
    let twin = null;
    if (!known && employer) {
      const near = await t.q('select id, title, employer, location, country, description from app.jobs where country is not distinct from $1 and stage <> \'closed\'', [country]);
      twin = near.find((j) => employerKey(j.employer) === employerKey(employer) && titleKey(j.title) === titleKey(title));
      // The same role, employer and location on a job board and on the employer's page is one opening.
      // Two employer pages can be two real vacancies, so those stay separate and are flagged for the owner.
      // A copy without any link, word for word the same, is the same opening too.
      if (twin && employerKey(twin.location) === employerKey(location)) {
        const theirs = (await t.q('select url from app.job_sources where job_id = $1', [twin.id])).map((r) => r.url), linked = urls.length && theirs.length;
        if (linked ? urls.every(isBoard) !== theirs.every(isBoard) : description.length > 100 && words(description) === words(twin.description)) known = await t.one('select * from app.jobs where id = $1', [twin.id]);
      }
    }
    const listing = {
      title, employer, country, location, description, apply_url: urls.find((u) => !isBoard(u)) || urls[0] || '', salary: clip(found.salary, 200),
      posted_on: found.posted_on || null, closes_on: found.closes_on || null, ...read,
    };
    if (known) {
      const keep = new Set(known.owner_edited);
      const set = {};
      for (const [k, v] of Object.entries(listing)) {
        const empty = v == null || v === '' || v === 'unknown' || (Array.isArray(v) && !v.length);
        if (keep.has(k) || empty || (k === 'country' && known.country) || (k === 'apply_url' && known.apply_url && !isBoard(known.apply_url) && isBoard(v))) continue;
        if (!description && ['skills', 'required_months', 'sponsorship', 'sponsorship_quote', 'work_mode'].includes(k)) continue;
        if (k === 'description' && v.length < known.description.length / 2) continue;
        set[k] = v;
      }
      if (found.opening) Object.assign(set, { opening: found.opening, opening_note: clip(found.opening_note, 300), verified_at: new Date() });
      set.retrieved_at = new Date();
      const cols = Object.keys(set);
      await t.q(`update app.jobs set ${cols.map((c, i) => `${c} = $${i + 2}`).join(', ')}, updated_at = now() where id = $1`, [known.id, ...cols.map((c) => set[c])]);
      for (const u of urls) await addSource(t, known.id, u, found.label);
      if (found.opening && found.opening !== known.opening) await event(t, known.id, 'opening', { from: known.opening, to: found.opening, note: found.opening_note || '' });
      return { id: known.id, added: false };
    }
    const row = {
      ...listing, opening: found.opening || 'unverified', opening_note: clip(found.opening_note, 300), verified_at: found.opening ? new Date() : null,
      stage, origin, search_id: searchId, possible_duplicate_of: twin?.id || null, ...extra,
    };
    const cols = Object.keys(row);
    const { id } = await t.one(`insert into app.jobs (${cols.join(', ')}) values (${cols.map((_, i) => `$${i + 1}`).join(', ')}) returning id`, cols.map((c) => row[c]));
    for (const u of urls) await addSource(t, id, u, found.label);
    await event(t, id, 'found', { origin, country });
    return { id, added: true, possibleDuplicate: Boolean(twin) };
  });
}
