#!/usr/bin/env bash
# Copies the owner's own job-ops records into Waypoint. job-ops is only read (its database is opened read-only), and
# only workspaces owned by the given job-ops login are included. Safe to run again: known jobs update in place.
#   scripts/import-job-ops.sh <job-ops username>            import
#   scripts/import-job-ops.sh <job-ops username> --dry-run  show what would be imported
set -euo pipefail
root="$(cd "$(dirname "$0")/.." && pwd)"
user="${1:?give the job-ops username}"; shift
script=$(cat <<'JS'
import Database from "/app/node_modules/better-sqlite3/lib/index.js";
const db = new Database("/app/data/jobs.db", { readonly: true });
const all = (s, ...a) => db.prepare(s).all(...a);
const me = all("select id from users where username = ?", process.argv[2])[0];
if (!me) { console.error("No such job-ops user"); process.exit(1); }
const out = all("select t.id, t.name from tenant_memberships m join tenants t on t.id = m.tenant_id where m.user_id = ? and m.role = 'owner'", me.id).map((t) => ({
  name: t.name,
  terms: all("select value from settings where tenant_id = ? and key = 'searchTerms'", t.id)[0]?.value ?? null,
  resume: JSON.parse(all("select resume_json from design_resume_documents where tenant_id = ? and user_id = ? order by updated_at desc limit 1", t.id, me.id)[0]?.resume_json ?? "null"),
  jobs: all("select id, source, title, employer, job_url, job_url_direct, application_link, location, is_remote, work_from_home_type, salary, date_posted, deadline, job_description, status, outcome, closed_at, applied_at, discovered_at from jobs where tenant_id = ? and user_id = ?", t.id, me.id),
  events: all("select application_id, from_stage, to_stage, occurred_at, outcome from stage_events where tenant_id = ? and user_id = ? order by occurred_at", t.id, me.id),
  tasks: all("select application_id, title, due_date, is_completed from tasks where tenant_id = ? and user_id = ?", t.id, me.id),
  notes: all("select job_id, content from job_notes where tenant_id = ? and user_id = ?", t.id, me.id),
}));
console.log(JSON.stringify(out));
JS
)
docker exec -i job-ops node --input-type=module - "$user" <<<"$script" \
  | docker compose -f "$root/compose.yml" exec -T web node server/import-job-ops.mjs "$@"
