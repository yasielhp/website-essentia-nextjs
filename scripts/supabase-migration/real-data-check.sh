#!/usr/bin/env bash
# real-data-check.sh: the runbook run for real with YOUR data (the files
# export-source.sh made), against a LOCAL Supabase stack, and compared with a
# throwaway PostgreSQL 15 loaded from the same dump. Nothing leaves this machine.
#
#   scripts/supabase-migration/real-data-check.sh --target-env FILE --export-dir DIR
#                                                 [--source-port 55433] [--keep-source] [--keep-data]
#
# FILE is the local stack's env (API_URL, DB_URL, ANON_KEY, SERVICE_ROLE_KEY, as
# for rehearsal.sh; the roles supabase_admin and postgres share DB_URL's
# password). DIR holds insforge-public.sql, users.json and refs.json.
#
# WHAT IT PROVES, which the synthetic rehearsal cannot: that the 38 real tables,
# 39 policies, 22 functions and the real privileges go through the filter,
# prepare-target.sql, the users import, restore.ts, storage-policies.sql and
# rewrite-urls.sql, and that parity.ts then finds the target equal to the
# source role by role. It does NOT cover the storage files (export-source.sh
# does not download them: import-storage.ts is proved by rehearsal.sh).
#
# STEPS: a PostgreSQL 15 container ("the source") is made to look like Insforge
# (roles, default ACLs, `auth` schema with the REAL users' ids: real-source.ts)
# and loaded with the real dump as project_admin; the target is put back to the
# stock image; then prepare-target -> users (plan, apply through the admin API)
# -> restore (dry run, apply) -> storage-policies.sql -> rewrite-urls.sql ->
# parity (--content) -> a short privilege check through the gateway with the
# public key.
#
# SAFETY: like rehearsal.sh it refuses a target that is not on this machine,
# looks like Insforge, or whose ports no docker container of this machine
# publishes; it deletes ALL users and buckets of the target stack (a throwaway
# one); it touches only the docker container essentia-realcheck-source; it never
# contacts Insforge, a VPS or any service. The target holds your real data
# while the script runs: unless --keep-data, the target is put back to the stock
# state at the end (also when a step fails) and the source container and the
# work directory are removed. It prints counts, names of tables and failed
# checks; no address in full, no hash, no key, no row.
set -euo pipefail

cd "$(dirname "$0")/../.."
M=scripts/supabase-migration
ENV_FILE="" EXPORT_DIR="" SOURCE_PORT=55433 KEEP_SOURCE=0 KEEP_DATA=0
while [ $# -gt 0 ]; do
  case "$1" in
    --target-env) ENV_FILE="$2"; shift 2 ;;
    --export-dir) EXPORT_DIR="$2"; shift 2 ;;
    --source-port) SOURCE_PORT="$2"; shift 2 ;;
    --keep-source) KEEP_SOURCE=1; shift ;;
    --keep-data) KEEP_DATA=1; shift ;;
    -h | --help) sed -n '2,36p' "$0"; exit 0 ;;
    *) echo "unknown argument: $1"; exit 2 ;;
  esac
done
[ -n "$ENV_FILE" ] && [ -r "$ENV_FILE" ] || { echo "--target-env FILE is required"; exit 2; }
[ -n "$EXPORT_DIR" ] || { echo "--export-dir DIR is required"; exit 2; }
DUMP="$EXPORT_DIR/insforge-public.sql" USERS="$EXPORT_DIR/users.json" REFS="$EXPORT_DIR/refs.json"
for f in "$DUMP" "$USERS" "$REFS"; do [ -r "$f" ] || { echo "missing $f"; exit 2; }; done
command -v bun >/dev/null || { echo "bun is required"; exit 2; }
command -v docker >/dev/null || { echo "docker is required"; exit 2; }

# ---- the target: local only (the same judgement as rehearsal.sh) -------------------------------
set -a; . "$ENV_FILE"; set +a
for v in API_URL DB_URL ANON_KEY SERVICE_ROLE_KEY; do
  [ -n "${!v:-}" ] || { echo "$v is missing in the env file"; exit 2; }
done
host_of() { bun -e 'console.log(new URL(process.argv[1]).hostname)' "$1"; }
port_of() { bun -e 'const u = new URL(process.argv[1]); console.log(u.port || (u.protocol === "https:" ? 443 : u.protocol.startsWith("postgres") ? 5432 : 80))' "$1"; }
for u in "$API_URL" "$DB_URL"; do
  h="$(host_of "$u")"
  case "$h" in localhost | 127.0.0.1 | ::1 | \[::1\] | host.docker.internal | *.localhost) ;; *)
    echo "refusing: $h is not on this machine"; exit 2 ;; esac
  case "$(echo "$u" | tr '[:upper:]' '[:lower:]')" in *insforge*) echo "refusing: the target looks like Insforge"; exit 2 ;; esac
  p="$(port_of "$u")"
  docker ps --format '{{.Ports}}' | grep -Eq ":${p}->[0-9]+/" ||
    { echo "refusing: no running docker container publishes port ${p} (an SSH tunnel to a real server looks the same)"; exit 2; }
done
db_url() { bun -e 'const u = new URL(process.env.DB_URL); u.username = process.argv[1]; console.log(u.toString())' "$1"; }
ADMIN_URL="$(db_url supabase_admin)"; PG_URL="$(db_url postgres)"
SRC_SUPER_PW="$(openssl rand -hex 8)"
SRC_URL="postgres://project_admin:realcheck-project-admin@127.0.0.1:${SOURCE_PORT}/sourcedb"

WORK="$(umask 077; mktemp -d "${TMPDIR:-/tmp}/essentia-realcheck.XXXXXX")"
FAILED=0
sql_file() { # ROLE FILE [PREAMBLE]
  TARGET_DATABASE_URL="$(db_url "$1")" bun -e 'import { SQL } from "bun"; import { readFileSync } from "node:fs";
    const s = new SQL({ url: process.env.TARGET_DATABASE_URL!, max: 1 });
    await s.unsafe((process.argv[2] ?? "") + readFileSync(process.argv[1], "utf8")); await s.close()' "$2" "${3:-}"; }
# the target back to the stock image, as rehearsal.sh does it before each run
reset_target() {
  TARGET_DATABASE_URL="$ADMIN_URL" bun -e 'import { SQL } from "bun"; import { WIPE_PUBLIC_SQL } from "./scripts/supabase-migration/restore-lib";
    const s = new SQL({ url: process.env.TARGET_DATABASE_URL!, max: 1 });
    await s.unsafe(WIPE_PUBLIC_SQL);
    for (const p of ["public_read_events", "admin_staff_upload_events", "admin_staff_update_events", "admin_staff_delete_events",
                     "authenticated_upload_events", "authenticated_update_events", "authenticated_delete_events"])
      await s.unsafe(`DROP POLICY IF EXISTS ${p} ON storage.objects`);
    await s.unsafe("DROP EXTENSION IF EXISTS btree_gist");
    await s.unsafe(`DO $$ DECLARE r text; k text; BEGIN FOREACH r IN ARRAY ARRAY[$a$postgres$a$, $a$supabase_admin$a$] LOOP
      FOREACH k IN ARRAY ARRAY[$a$TABLES$a$, $a$SEQUENCES$a$, $a$FUNCTIONS$a$] LOOP
        EXECUTE format($f$ALTER DEFAULT PRIVILEGES FOR ROLE %I IN SCHEMA public REVOKE ALL ON %s FROM postgres, anon, authenticated, service_role$f$, r, k);
        EXECUTE format($f$ALTER DEFAULT PRIVILEGES FOR ROLE %I IN SCHEMA public GRANT ALL ON %s TO postgres, anon, authenticated, service_role$f$, r, k);
      END LOOP;
      EXECUTE format($f$ALTER DEFAULT PRIVILEGES FOR ROLE %I GRANT EXECUTE ON FUNCTIONS TO PUBLIC$f$, r); END LOOP; END $$`);
    await s.close()'
  TARGET_DATABASE_URL="$ADMIN_URL" TARGET_SUPABASE_URL="$API_URL" SUPABASE_SERVICE_ROLE_KEY="$SERVICE_ROLE_KEY" \
    TARGET_SUPABASE_ANON_KEY="$ANON_KEY" bun $M/rehearsal-checks.ts reset
}
cleanup() {
  local rc=$?
  if [ "$KEEP_DATA" != 1 ]; then
    echo; echo "== clean-up: the target back to the stock state (your data is removed from it)"
    reset_target >/dev/null 2>&1 || echo "WARNING: could not put the target back; run it again or delete its volumes"
  fi
  [ "$KEEP_SOURCE" = 1 ] || docker rm -f essentia-realcheck-source >/dev/null 2>&1 || true
  rm -rf "$WORK"
  exit $rc
}
trap cleanup EXIT
say() { echo; echo "== $*"; }
fail() { echo "FAIL  $*"; FAILED=$((FAILED + 1)); }
pass() { echo "PASS  $*"; }
export TARGET_SUPABASE_URL="$API_URL" SUPABASE_SERVICE_ROLE_KEY="$SERVICE_ROLE_KEY" TARGET_SUPABASE_ANON_KEY="$ANON_KEY"
export SOURCE_DATABASE_URL="$SRC_URL"

say "the dump: what the filter does with it (read the dropped list)"
echo "dump: $(wc -c < "$DUMP" | tr -d ' ') bytes, $(grep -c '^CREATE TABLE' "$DUMP") tables, $(grep -c '^CREATE POLICY' "$DUMP") policies, $(grep -c '^CREATE FUNCTION' "$DUMP") functions"
OLD_HOSTS="$(grep -o -E 'https?://[A-Za-z0-9.-]+\.insforge\.app' "$DUMP" | sed -E 's#https?://##' | sort -u || true)"
OLD_HOST="$(echo "$OLD_HOSTS" | head -1)"
echo "old file host(s) in the dump: ${OLD_HOSTS:-none}"

say "source: PostgreSQL 15 stand-in, roles and default ACLs of Insforge, the REAL users' ids, then the real dump as project_admin"
docker rm -f essentia-realcheck-source >/dev/null 2>&1 || true
docker run -d --name essentia-realcheck-source -e POSTGRES_PASSWORD="$SRC_SUPER_PW" -e POSTGRES_DB=sourcedb \
  -p "127.0.0.1:${SOURCE_PORT}:5432" postgres:15 >/dev/null
for _ in $(seq 90); do
  [ "$(docker logs essentia-realcheck-source 2>&1 | grep -c 'ready to accept connections')" -ge 2 ] && break; sleep 1; done
bun $M/real-source.ts --users "$USERS" > "$WORK/source-admin.sql"
sed -i.bak "s/rehearsal-project-admin/realcheck-project-admin/" "$WORK/source-admin.sql" && rm -f "$WORK/source-admin.sql.bak"
docker exec -i essentia-realcheck-source psql -U postgres -d sourcedb -v ON_ERROR_STOP=1 -q < "$WORK/source-admin.sql"
# the dump may have statements a stand-in cannot run (a COMMENT on schema public, a grant to a role it lacks): they are counted, never printed with row data
docker exec -i -e PGPASSWORD=realcheck-project-admin essentia-realcheck-source psql -h 127.0.0.1 -U project_admin -d sourcedb -q -o /dev/null < "$DUMP" 2> "$WORK/load.err" || true
# the default ACLs of Insforge go on only now: a dump has no REVOKE against default privileges, so with them on before the load
# the stand-in would hold writes the real source does not (the dump only GRANTs what the real tables have)
bun $M/real-source.ts --default-acls | docker exec -i essentia-realcheck-source psql -U postgres -d sourcedb -v ON_ERROR_STOP=1 -q
ERRORS="$(grep -c '^ERROR:' "$WORK/load.err" || true)"
echo "load of the dump into the source: $ERRORS error(s)"
grep '^ERROR:' "$WORK/load.err" | cut -c1-150 | sort | uniq -c | sort -rn | head -8 || true
SRC_TABLES="$(docker exec essentia-realcheck-source psql -U postgres -d sourcedb -Atc "select count(*) from information_schema.tables where table_schema='public' and table_type='BASE TABLE'")"
echo "source: $SRC_TABLES tables in public"

say "target: back to the stock state"
reset_target

say "prepare-target.sql as supabase_admin, twice (the second must change nothing)"
sql_file supabase_admin $M/prepare-target.sql; sql_file supabase_admin $M/prepare-target.sql

say "users: plan, then import through the admin API, twice (the second must create nobody)"
bun $M/import-users.ts --users "$USERS" --refs "$REFS" | grep -v -E '^  (api|skip)' | tail -12
bun $M/import-users.ts --users "$USERS" --refs "$REFS" --apply | grep -E '^(created|skipped|problem)' || true
bun $M/import-users.ts --users "$USERS" --refs "$REFS" --apply | grep -E '^(created|skipped|problem)' || true

say "restore as postgres: dry run, then apply (read the dropped list and every warning)"
export TARGET_DATABASE_URL="$PG_URL"
bun $M/restore.ts --dump "$DUMP" | grep -v -E '^\s+(INSERT|CREATE TABLE)' | cut -c1-230 | tail -30
bun $M/restore.ts --dump "$DUMP" --apply | tail -3

say "storage-policies.sql, then rewrite-urls.sql (twice)"
sql_file supabase_admin $M/storage-policies.sql && pass "storage policies applied (their own assertion passed)"
if [ -n "$OLD_HOST" ]; then
  PRE="SET app.old_base = 'https://$OLD_HOST'; SET app.new_base = '$API_URL';"
  sql_file postgres $M/rewrite-urls.sql "$PRE"; sql_file postgres $M/rewrite-urls.sql "$PRE"
  pass "rewrite-urls.sql applied twice"
else
  echo "no Insforge file address in the dump: rewrite-urls.sql not needed"
fi

say "parity: every table's rows and content, privileges role by role, RLS, policies, constraints, indexes, function bodies, triggers, default ACLs"
export TARGET_DATABASE_URL="$ADMIN_URL"
if [ -n "$OLD_HOST" ]; then PARITY_ARGS=(--content --old-host "$OLD_HOST"); else PARITY_ARGS=(--content); fi
bun $M/parity.ts "${PARITY_ARGS[@]}" --verbose 2>&1 | cut -c1-230 | tail -40 || true
if bun $M/parity.ts "${PARITY_ARGS[@]}" >/dev/null 2>&1; then pass "parity: no difference outside the allow-list"; else fail "parity found differences (see above)"; fi

say "the public key through the gateway: it must not write, execute or sign up"
code() { curl -s -o /dev/null -w '%{http_code}' "$@"; }
ANON=(-H "apikey: $ANON_KEY" -H "Authorization: Bearer $ANON_KEY" -H "Content-Type: application/json")
for t in coupons promo_windows bookings; do
  c="$(code -X POST "$API_URL/rest/v1/$t" "${ANON[@]}" -d '{}')"
  case "$c" in 401 | 403) pass "anon cannot write $t (HTTP $c)" ;; *) fail "anon POST $t answered HTTP $c" ;; esac
done
for f in reserve_coupon upsert_contact; do
  c="$(code -X POST "$API_URL/rest/v1/rpc/$f" "${ANON[@]}" -d '{}')"
  case "$c" in 401 | 403 | 404) pass "anon cannot execute $f (HTTP $c)" ;; *) fail "anon rpc $f answered HTTP $c" ;; esac
done
c="$(code -X POST "$API_URL/auth/v1/signup" "${ANON[@]}" -d '{"email":"nobody@example.test","password":"Whatever-123-xx"}')"
case "$c" in 403 | 422) pass "anon cannot sign up (HTTP $c)" ;; *) fail "anon signup answered HTTP $c" ;; esac

echo
if [ "$FAILED" = 0 ]; then echo "REAL-DATA CHECK GREEN"; else echo "REAL-DATA CHECK: $FAILED FAILED"; exit 1; fi
