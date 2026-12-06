#!/usr/bin/env bash
# essentia-backup.sh: the daily, ENCRYPTED backup of the self-hosted Supabase on the VPS.
# Runs ON THE VPS as root (installed at /usr/local/sbin/essentia-backup.sh, scheduled by
# essentia-backup.timer). See backup-restore-test.sh for the restore test, run from a laptop.
#
# WHAT IT BACKS UP
#   db-<stamp>.dump.age       pg_dump -Fc of the WHOLE database `essentia` (auth, storage, public, with
#                             owners and privileges), made inside the supabase-db container
#   storage-<stamp>.tar.age   the S3 backend's data directory (the uploaded files, consents included)
#   SHA256SUMS-<stamp>        checksums of the two files above (of the encrypted files)
# Everything is encrypted with `age` for the PUBLIC key in /etc/essentia-backup/recipient.txt BEFORE it
# touches the disk: whoever reads the VPS (or the offsite bucket) cannot read a backup. The private key is
# NOT on the VPS: it lives on the owner's laptop and in his password manager. Lose it and the backups are
# unreadable; keep it safe and they are the only thing that survives the loss of the VPS.
#
# WHERE: /var/backups/essentia/{daily,weekly} (mode 700). Daily files are kept 14 days, the Sunday copy of
# each week 70 days. /var/backups/essentia/LAST_OK holds the UTC time of the last complete run (monitoring
# reads it). These copies are on the SAME disk as the data: they protect against a mistake, not against
# losing the VPS. The OFFSITE copy is the optional block at the end: it runs only if
# /etc/essentia-backup/offsite.env exists (RCLONE_* variables and OFFSITE_REMOTE), and it must point to a
# bucket in the EU (the privacy policy names the provider).
#
# WHAT IT NEVER DOES: stop or change a service, write to the database, print a secret, or keep an
# unencrypted copy (a failed run removes its temporary files).
set -euo pipefail
umask 077

RECIPIENT_FILE=/etc/essentia-backup/recipient.txt
OFFSITE_ENV=/etc/essentia-backup/offsite.env
DEST=/var/backups/essentia
KEEP_DAILY_DAYS=14
KEEP_WEEKLY_DAYS=70

fail() { echo "essentia-backup: $*" >&2; exit 1; }
command -v age >/dev/null || fail "age is not installed (apt-get install age)"
[ -s "$RECIPIENT_FILE" ] || fail "no recipient in $RECIPIENT_FILE"

DB=$(docker ps --format '{{.Names}}' | grep '^supabase-db' | head -1 || true)
MINIO=$(docker ps --format '{{.Names}}' | grep '^supabase-minio' | head -1 || true)
[ -n "$DB" ] || fail "the supabase-db container is not running"
[ -n "$MINIO" ] || fail "the supabase-minio container is not running"
STORAGE_DIR=$(docker inspect "$MINIO" -f '{{range .Mounts}}{{if eq .Destination "/data"}}{{.Source}}{{end}}{{end}}')
[ -d "$STORAGE_DIR" ] || fail "the storage data directory was not found"

STAMP=$(date -u +%Y%m%dT%H%M%SZ)
mkdir -p "$DEST/daily" "$DEST/weekly"
chmod 700 "$DEST" "$DEST/daily" "$DEST/weekly"
TMP=$(mktemp -d "$DEST/.tmp.XXXXXX")
trap 'rm -rf "$TMP"' EXIT

# 1. The database. A dump that fails halfway fails the pipeline (pipefail) and nothing is kept.
docker exec "$DB" pg_dump -U supabase_admin -d essentia -Fc | age -R "$RECIPIENT_FILE" -o "$TMP/db-$STAMP.dump.age"

# 2. The files. A file rewritten while tar reads is not an error here.
tar --warning=no-file-changed -C "$STORAGE_DIR" -cf - . | age -R "$RECIPIENT_FILE" -o "$TMP/storage-$STAMP.tar.age"

for f in "$TMP"/db-*.age "$TMP"/storage-*.age; do
  [ -s "$f" ] || fail "an empty backup file was produced: $(basename "$f")"
done
(cd "$TMP" && sha256sum "db-$STAMP.dump.age" "storage-$STAMP.tar.age" > "SHA256SUMS-$STAMP")

mv "$TMP"/* "$DEST/daily/"
if [ "$(date -u +%u)" = 7 ]; then cp "$DEST/daily/"*"$STAMP"* "$DEST/weekly/"; fi
find "$DEST/daily" -type f -mtime +"$KEEP_DAILY_DAYS" -delete
find "$DEST/weekly" -type f -mtime +"$KEEP_WEEKLY_DAYS" -delete

# 3. Offsite, only when configured.
if [ -r "$OFFSITE_ENV" ]; then
  # shellcheck disable=SC1090
  . "$OFFSITE_ENV"
  [ -n "${OFFSITE_REMOTE:-}" ] || fail "offsite.env does not set OFFSITE_REMOTE"
  command -v rclone >/dev/null || fail "rclone is not installed (apt-get install rclone)"
  rclone copy --include "*$STAMP*" "$DEST/daily" "$OFFSITE_REMOTE/daily"
  # Offsite retention: 35 days of daily files. Only after the copy above succeeded (set -e stops here
  # otherwise), so a broken upload never deletes the older copies and leaves none.
  rclone delete --min-age 35d "$OFFSITE_REMOTE/daily"
  echo "offsite: copied"
else
  echo "offsite: not configured (these copies are on the same disk as the data)"
fi

date -u +%FT%TZ > "$DEST/LAST_OK"
echo "ok $STAMP: db $(stat -c %s "$DEST/daily/db-$STAMP.dump.age") bytes, files $(stat -c %s "$DEST/daily/storage-$STAMP.tar.age") bytes (encrypted)"
