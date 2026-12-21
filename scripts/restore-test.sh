#!/usr/bin/env bash
# Proves the newest backup can be restored: loads it into a throwaway database with no network and counts the records.
set -euo pipefail
root="$(cd "$(dirname "$0")/.." && pwd)"
dump="${1:-$(ls -1 "$root"/backups/waypoint-*.dump | tail -1)}"
id=$(docker run -d --rm --network none --memory 256m --tmpfs /var/lib/postgresql/data -e POSTGRES_HOST_AUTH_METHOD=trust -e POSTGRES_DB=restore postgres:16-alpine -c fsync=off)
trap 'docker rm -f "$id" >/dev/null 2>&1 || true' EXIT
for _ in $(seq 60); do docker exec "$id" pg_isready -q -h 127.0.0.1 -U postgres -d restore && break; sleep 0.5; done
docker exec -i "$id" pg_restore -h 127.0.0.1 -U postgres -d restore --no-owner --no-privileges --exit-on-error < "$dump"
echo "Restored $(basename "$dump"):"
docker exec "$id" psql -h 127.0.0.1 -U postgres -d restore -Atc "select 'jobs '||count(*) from app.jobs union all select 'roles '||count(*) from app.evidence union all select 'profiles '||count(*) from app.profiles union all select 'drafts '||count(*) from app.drafts union all select 'events '||count(*) from app.events"
