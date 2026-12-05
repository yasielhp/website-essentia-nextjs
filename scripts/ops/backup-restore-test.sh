#!/usr/bin/env bash
# backup-restore-test.sh: PROVES that the latest backup on the VPS can be restored, which is the only
# thing that makes a backup a backup. Run it from a laptop that has Docker, `age` and the PRIVATE key
# (the VPS cannot decrypt its own backups on purpose).
#
#   scripts/ops/backup-restore-test.sh --host root@<vps ip> [--key ~/.config/essentia-backup/age.key] [--keep]
#
# WHAT IT DOES: copies the newest db-*.dump.age, storage-*.tar.age and SHA256SUMS from
# /var/backups/essentia/daily (read only on the VPS), checks the checksums, decrypts them into a private
# temporary folder, starts a THROWAWAY container of the same Supabase Postgres image the VPS runs, restores
# the dump into a new database there, compares the row counts of the tables that matter with the live
# database (read only) and lists the files archive. It removes the container and the decrypted files at the
# end (--keep leaves the folder, for a look). WHAT IT NEVER DOES: write to the VPS, touch Insforge, publish a
# port or print a row of data. The decrypted copy holds personal data: it lives only in the temp folder.
#
# A difference in counts is normal only if the live database changed after the backup was taken; on a
# quiet database (before the cutover) it must be zero. Exit 0 = restored and counts equal.
set -euo pipefail
umask 077

HOST="" KEY="$HOME/.config/essentia-backup/age.key" KEEP=0
while [ $# -gt 0 ]; do
  case "$1" in
    --host) HOST="${2:-}"; shift 2 ;;
    --key) KEY="${2:-}"; shift 2 ;;
    --keep) KEEP=1; shift ;;
    -h | --help) sed -n '2,20p' "$0"; exit 0 ;;
    *) echo "unknown argument: $1" >&2; exit 2 ;;
  esac
done
[ -n "$HOST" ] || { echo "missing --host user@address" >&2; exit 2; }
[ -r "$KEY" ] || { echo "the private key $KEY is not readable" >&2; exit 2; }
for c in age docker ssh scp shasum; do command -v "$c" >/dev/null || { echo "$c not found" >&2; exit 1; }; done
docker info >/dev/null 2>&1 || { echo "the Docker daemon is not running" >&2; exit 1; }

IMAGE=supabase/postgres:17.6.1.136
NAME=essentia-restore-test
WORK=$(mktemp -d)
cleanup() {
  docker rm -f "$NAME" >/dev/null 2>&1 || true
  if [ "$KEEP" = 1 ]; then echo "kept: $WORK (decrypted personal data: delete it)"; else rm -rf "$WORK"; fi
}
trap cleanup EXIT

REMOTE_DIR=/var/backups/essentia/daily
LATEST=$(ssh -o BatchMode=yes "$HOST" "ls -1 $REMOTE_DIR/db-*.dump.age | sort | tail -1")
[ -n "$LATEST" ] || { echo "no backup found in $REMOTE_DIR" >&2; exit 1; }
STAMP=$(basename "$LATEST" | sed -E 's/^db-(.*)\.dump\.age$/\1/')
echo "backup: $STAMP (LAST_OK on the VPS: $(ssh -o BatchMode=yes "$HOST" 'cat /var/backups/essentia/LAST_OK'))"
for f in "db-$STAMP.dump.age" "storage-$STAMP.tar.age" "SHA256SUMS-$STAMP"; do
  scp -q -o BatchMode=yes "$HOST:$REMOTE_DIR/$f" "$WORK/$f"
done
(cd "$WORK" && shasum -a 256 -c "SHA256SUMS-$STAMP" >/dev/null) && echo "checksums: ok"
age -d -i "$KEY" -o "$WORK/db.dump" "$WORK/db-$STAMP.dump.age"
age -d -i "$KEY" -o "$WORK/storage.tar" "$WORK/storage-$STAMP.tar.age"
echo "decrypted: db $(wc -c < "$WORK/db.dump" | tr -d ' ') bytes, files $(wc -c < "$WORK/storage.tar" | tr -d ' ') bytes"

docker run -d --name "$NAME" -e POSTGRES_PASSWORD="restore-test-$RANDOM$RANDOM" "$IMAGE" >/dev/null
echo -n "waiting for the throwaway Postgres "
ready=0
for _ in $(seq 1 90); do
  if docker exec "$NAME" psql -U supabase_admin -d postgres -Atc "select count(*) from pg_roles where rolname = 'authenticator'" 2>/dev/null | grep -q '^1$'; then
    ready=1; break
  fi
  echo -n "."; sleep 2
done
echo
[ "$ready" = 1 ] || { echo "the throwaway Postgres did not become ready" >&2; exit 1; }

docker exec "$NAME" psql -U supabase_admin -d postgres -qc "create database restored" >/dev/null
# The Realtime and Edge Functions services create these roles when they start; a bare Postgres container has
# not run them, and the dump grants to or is owned by them. Not a data problem: the roles exist on the VPS.
for role in supabase_realtime_admin supabase_functions_admin; do
  docker exec "$NAME" psql -U supabase_admin -d postgres -qc "create role $role nologin" >/dev/null 2>&1 || true
done
set +e
docker exec -i "$NAME" pg_restore -U supabase_admin -d restored < "$WORK/db.dump" 2> "$WORK/restore.err"
RESTORE_RC=$?
set -e
ERRORS=$(grep -c '^pg_restore: error' "$WORK/restore.err" || true)
echo "pg_restore: exit $RESTORE_RC, $ERRORS error line(s)"
if [ "$ERRORS" -gt 0 ]; then
  echo "  distinct errors (count, message):"
  grep '^pg_restore: error' "$WORK/restore.err" | sed -E 's/^pg_restore: error: //' | cut -c1-170 | sort | uniq -c | sort -rn | sed 's/^/   /'
fi

COUNT_SQL="select 'bookings', count(*) from public.bookings union all select 'contacts', count(*) from public.contacts union all select 'profiles', count(*) from public.profiles union all select 'coupons', count(*) from public.coupons union all select 'booking_events', count(*) from public.booking_events union all select 'auth.users', count(*) from auth.users union all select 'storage.objects', count(*) from storage.objects order by 1"
docker exec "$NAME" psql -U supabase_admin -d restored -At -F ' ' -c "$COUNT_SQL" > "$WORK/counts.restored"
ssh -o BatchMode=yes "$HOST" "docker exec \$(docker ps --format '{{.Names}}' | grep '^supabase-db' | head -1) psql -U supabase_admin -d essentia -At -F ' ' -c \"$COUNT_SQL\"" > "$WORK/counts.live"
echo "rows (restored | live):"
paste -d'|' "$WORK/counts.restored" "$WORK/counts.live" | sed 's/^/  /'
SAME=1
cmp -s "$WORK/counts.restored" "$WORK/counts.live" || SAME=0

FILES=$(tar -tf "$WORK/storage.tar" | grep -v '/$' | grep -vc '\.minio\.sys' || true)
echo "files archive: $FILES entries outside minio's own metadata"

if [ "$RESTORE_RC" -le 1 ] && [ "$SAME" = 1 ] && [ "$FILES" -gt 0 ]; then
  echo "RESTORE TEST OK"
else
  echo "RESTORE TEST FAILED (restore exit $RESTORE_RC, counts equal: $SAME, files: $FILES)" >&2
  exit 1
fi
