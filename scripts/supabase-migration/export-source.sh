#!/usr/bin/env bash
# export-source.sh: makes the files the runbook needs from the LIVE Insforge
# database, READ ONLY, without the connection string ever being printed:
#
#   insforge-public.sql   pg_dump of schema `public` only (input of restore.ts)
#   users.json, refs.json the auth users and what points at them (input of
#                         import-users.ts; made by export-users.ts)
#
# USAGE (run it yourself in a terminal, so the credential never goes through a
# chat; from the repository root):
#
#   scripts/supabase-migration/export-source.sh --out-dir /absolute/path/outside/the/repo
#   scripts/supabase-migration/export-source.sh --out-dir ... --dry-run     (prints what it
#                                                  would do, writes nothing, no connection)
#   scripts/supabase-migration/export-source.sh --out-dir ... --url-env NAME
#       takes the connection URL from the environment variable NAME instead of
#       asking the Insforge CLI (npx @insforge/cli db connection-string)
#
# WHAT IT NEEDS: Docker running (a postgres:17.6 container runs pg_dump: the
# machine has no pg client, and a newer pg_dump can dump an older server), bun,
# and, unless --url-env is used, the Insforge CLI logged in to the project.
#
# WHAT IT DOES: reads the connection URL, prints only host, port, database and
# user (never the password), runs pg_dump (the exact options of restore.ts's
# header: --schema=public --no-owner --inserts --rows-per-insert=200, privileges
# kept) and export-users.ts (one READ ONLY transaction). The password reaches
# the child processes through environment variables, never through a command
# line. Everything is written with mode 0600 into --out-dir.
# WHAT IT NEVER DOES: write to the source, print a secret, write inside the
# repository, or overwrite an existing file.
#
# The files hold personal data (names, addresses, phones, consents, password
# hashes): keep them out of the repository and delete them after the cutover.
set -euo pipefail
umask 077

OUT_DIR="" DRY=0 URL_ENV=""
while [ $# -gt 0 ]; do
  case "$1" in
    --out-dir) OUT_DIR="${2:-}"; shift 2 ;;
    --dry-run) DRY=1; shift ;;
    --url-env) URL_ENV="${2:-}"; shift 2 ;;
    -h | --help) sed -n '2,36p' "$0"; exit 0 ;;
    *) echo "unknown argument: $1 (see the header of this file)" >&2; exit 2 ;;
  esac
done

REPO_ROOT="$(cd "$(dirname "$0")/../.." && pwd -P)"
[ -n "$OUT_DIR" ] || { echo "missing --out-dir (an absolute path outside the repository)" >&2; exit 2; }
case "$OUT_DIR" in /*) ;; *) echo "--out-dir must be an absolute path" >&2; exit 2 ;; esac
# Nothing is created before this check: the folder is judged by its real path
# when it exists, by the path as given when it does not.
OUT_REAL="$(cd "$OUT_DIR" 2>/dev/null && pwd -P || echo "$OUT_DIR")"
case "$OUT_REAL/" in
  "$REPO_ROOT"/*) echo "refusing: --out-dir is inside the repository ($REPO_ROOT). Use a folder outside it." >&2; exit 2 ;;
esac

DUMP="$OUT_REAL/insforge-public.sql"
USERS="$OUT_REAL/users.json"
REFS="$OUT_REAL/refs.json"
for f in "$DUMP" "$USERS" "$REFS"; do
  if [ -e "$f" ]; then echo "refusing to overwrite $f: move or delete it first" >&2; exit 2; fi
done

# 1. The connection URL, held in a variable and never printed.
if [ -n "$URL_ENV" ]; then
  URL="${!URL_ENV:-}"
  [ -n "$URL" ] || { echo "environment variable $URL_ENV is empty" >&2; exit 2; }
elif [ "$DRY" = 1 ]; then
  echo "dry run: would ask the Insforge CLI for the connection URL (db connection-string)"
  URL=""
else
  RAW="$(npx -y @insforge/cli@latest db connection-string 2>/dev/null || true)"
  URL="$(printf '%s\n' "$RAW" | grep -E -o 'postgres(ql)?://[^[:space:]]+' | tail -1 || true)"
  unset RAW
  [ -n "$URL" ] || { echo "the Insforge CLI did not print a postgres:// URL (is it logged in to the project?)" >&2; exit 1; }
fi

# 2. Split it WITHOUT putting the password on any command line.
if [ -n "$URL" ]; then
  # Captured first: a failing parse must stop the script (an eval of a failing
  # substitution would not).
  PARSED="$(URL="$URL" python3 - <<'PY'
import os, shlex, sys
from urllib.parse import urlparse, unquote, parse_qs
u = urlparse(os.environ["URL"])
if u.scheme not in ("postgres", "postgresql") or not u.hostname:
    sys.exit("not a postgres URL")
q = parse_qs(u.query)
pairs = {
    "SRC_HOST": u.hostname,
    "SRC_PORT": str(u.port or 5432),
    "SRC_USER": unquote(u.username or ""),
    "SRC_PASS": unquote(u.password or ""),
    "SRC_DB": (u.path or "/").lstrip("/") or "postgres",
    "SRC_SSL": (q.get("sslmode") or ["require"])[0],
}
for k, v in pairs.items():
    print(f"{k}={shlex.quote(v)}")
PY
)"
  eval "$PARSED"
  unset PARSED
  case "$SRC_HOST" in
    127.0.0.1 | localhost | 0.0.0.0) echo "note: the source host is local ($SRC_HOST); inside Docker use host.docker.internal" >&2 ;;
  esac
  echo "source: host=$SRC_HOST port=$SRC_PORT database=$SRC_DB user=$SRC_USER sslmode=$SRC_SSL (password not shown)"
else
  SRC_HOST="<host>" SRC_PORT="<port>" SRC_USER="<user>" SRC_DB="<database>" SRC_SSL="require" SRC_PASS=""
fi

DUMP_CMD=(docker run --rm -e PGPASSWORD -e PGSSLMODE postgres:17.6
  pg_dump --host "$SRC_HOST" --port "$SRC_PORT" --username "$SRC_USER" --dbname "$SRC_DB"
  --schema=public --no-owner --inserts --rows-per-insert=200)

if [ "$DRY" = 1 ]; then
  echo "dry run, nothing written. It would run:"
  echo "  PGPASSWORD=*** PGSSLMODE=$SRC_SSL ${DUMP_CMD[*]} > $DUMP"
  echo "  SOURCE_DATABASE_URL=*** bun scripts/supabase-migration/export-users.ts --users-out $USERS --refs-out $REFS"
  exit 0
fi

mkdir -p "$OUT_REAL"
OUT_REAL="$(cd "$OUT_REAL" && pwd -P)"
DUMP="$OUT_REAL/insforge-public.sql"
USERS="$OUT_REAL/users.json"
REFS="$OUT_REAL/refs.json"
for f in "$DUMP" "$USERS" "$REFS"; do
  if [ -e "$f" ]; then echo "refusing to overwrite $f: move or delete it first" >&2; exit 2; fi
done
command -v docker >/dev/null || { echo "docker not found" >&2; exit 1; }
docker info >/dev/null 2>&1 || { echo "the Docker daemon is not running: start Docker Desktop" >&2; exit 1; }
command -v bun >/dev/null || { echo "bun not found" >&2; exit 1; }

# 3. The dump. A partial file is removed on any failure.
cleanup() { rm -f "$DUMP" "$USERS" "$REFS" 2>/dev/null || true; }
trap 'rc=$?; [ $rc -ne 0 ] && cleanup; exit $rc' EXIT
echo "dumping schema public (read only) ..."
PGPASSWORD="$SRC_PASS" PGSSLMODE="$SRC_SSL" "${DUMP_CMD[@]}" > "$DUMP"
chmod 600 "$DUMP"
grep -q "PostgreSQL database dump complete" "$DUMP" || { echo "the dump did not finish (no completion line): removed" >&2; exit 1; }
echo "dump: $(wc -c < "$DUMP" | tr -d ' ') bytes, $(grep -c '^INSERT INTO' "$DUMP" || true) INSERT statements, $(grep -c '^CREATE TABLE' "$DUMP" || true) tables"

# 4. The users and what points at them.
echo "exporting auth users (read only) ..."
(cd "$REPO_ROOT" && SOURCE_DATABASE_URL="$URL" bun scripts/supabase-migration/export-users.ts --users-out "$USERS" --refs-out "$REFS")
chmod 600 "$USERS" "$REFS"

trap - EXIT
echo
echo "done. Files (mode 600, personal data: keep them out of the repo, delete after the cutover):"
echo "  $DUMP"
echo "  $USERS"
echo "  $REFS"
echo "Tell Claude only these paths, never the connection URL."
