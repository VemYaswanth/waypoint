#!/bin/sh
# Runs in the backup container: one dump and one copy of the résumé files a day, 21 days kept. "once" makes one now.
umask 077
run() {
  stamp=$(date -u +%Y%m%d-%H%M%S)
  if PGPASSWORD="$(cat /run/waypoint/db-backup)" pg_dump -h db -U waypoint_backup -d waypoint -Fc --no-owner -n app -n delivery -f "/backups/.waypoint-$stamp.dump" \
    && tar -czf "/backups/.files-$stamp.tgz" -C /files .; then
    mv "/backups/.waypoint-$stamp.dump" "/backups/waypoint-$stamp.dump" && mv "/backups/.files-$stamp.tgz" "/backups/files-$stamp.tgz" && echo "backup $stamp done"
    find /backups -maxdepth 1 \( -name 'waypoint-*.dump' -o -name 'files-*.tgz' \) -mtime +21 -delete
  else
    rm -f "/backups/.waypoint-$stamp.dump" "/backups/.files-$stamp.tgz"; echo "backup $stamp FAILED"; return 1
  fi
}
[ "$1" = once ] && { run; exit $?; }
trap 'exit 0' TERM INT
while :; do
  newest=$(find /backups -maxdepth 1 -name 'waypoint-*.dump' -mmin -1430 | head -1)
  [ -n "$newest" ] || run
  sleep 600 & wait $!
done
