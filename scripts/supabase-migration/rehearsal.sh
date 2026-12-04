#!/usr/bin/env bash
# rehearsal.sh: the migration's runbook, run for real against a LOCAL Supabase
# stack and a throwaway PostgreSQL 15 that imitates Insforge (plan, phase 2).
#
#   scripts/supabase-migration/rehearsal.sh --target-env FILE [--runs 2] [--inject]
#                                           [--source-port 55432] [--work DIR] [--keep-work] [--keep-source]
#                                           [--auth-gateway closed]
#
# FILE holds the local stack's API_URL (the gateway), DB_URL (its Postgres),
# ANON_KEY and SERVICE_ROLE_KEY, as `supabase status -o env` prints them. It is
# sourced, never printed. The roles supabase_admin and postgres are assumed to
# share DB_URL's password (a local stack does). Needs docker and bun.
#
# EVERY RUN starts from scratch (the target's public schema, auth users, buckets,
# storage policies, btree_gist and the default ACLs of the images are put back to
# the stock state), then does, in the runbook's order, printing each step and
# its seconds: source -> dump -> prepare-target.sql (twice) -> export/import of
# users and a sign-in of each -> restore (dry run, apply, a refusal on a
# non-empty target, a failure halfway that must roll back, a wipe) ->
# storage-policies.sql -> import-storage -> rewrite-urls.sql -> parity.ts
# (green) -> privilege smoke test (SQL as anon/authenticated/service_role, then
# HTTP through the gateway, then real tokens: an administrator and a staff account
# may write bucket `events` through Storage, a client and the public key may not)
# -> parity again (green). With --inject, the last
# step of run 1 is parity's own test: one difference at a time is put into the
# target and parity must see it. The exit criterion of the phase is two runs, each
# with parity green: use --runs 2 (the default).
#
# --auth-gateway closed adds, to the smoke test, the proof that the gateway admits ONLY the
# service key to /auth/v1/* (the public key, a bearer alone and no key are refused by the
# gateway itself on sign-in, sign-up, recovery, codes, links, user and settings, and the
# service key gets through to GoTrue). Give it only to a stack set up the way the VPS's must
# be (plan, phase 1): a local Supabase CLI stack has no such rule and fails it, as it should.
# Every sign-in this script makes sends the service key as the apikey, as the app does.
#
# SAFETY: it refuses a target whose API_URL or DB_URL is not on this machine,
# looks like Insforge, or whose port no docker container of this machine publishes
# (the host name 127.0.0.1 alone would also be an SSH tunnel to the live database).
# It deletes ALL users and buckets of the target stack (it is a rehearsal target:
# do not point it at anything you want to keep); it touches only docker containers
# named essentia-rehearsal-*; it never contacts Insforge, a VPS or any service.
# Nothing secret is printed. The work directory holds the dump, the users' hashes
# and the fake passwords (mode 0600/0700) and is deleted at the end unless
# --keep-work. The target ends restored and at parity, not stock: the next run
# (or this script's own first step) puts it back.
set -euo pipefail

cd "$(dirname "$0")/../.."
M=scripts/supabase-migration
ENV_FILE="" RUNS=2 INJECT=0 SOURCE_PORT=55432 WORK="" KEEP_WORK=0 KEEP_SOURCE=0 AUTH_GATEWAY=""
while [ $# -gt 0 ]; do
  case "$1" in
    --target-env) ENV_FILE="$2"; shift 2 ;;
    --runs) RUNS="$2"; shift 2 ;;
    --inject) INJECT=1; shift ;;
    --source-port) SOURCE_PORT="$2"; shift 2 ;;
    --work) WORK="$2"; shift 2 ;;
    --keep-work) KEEP_WORK=1; shift ;;
    --keep-source) KEEP_SOURCE=1; shift ;;
    --auth-gateway) AUTH_GATEWAY="$2"; shift 2 ;;
    *) echo "unknown argument $1 (see the header)"; exit 2 ;;
  esac
done
[ -n "$ENV_FILE" ] && [ -r "$ENV_FILE" ] || { echo "--target-env FILE is required"; exit 2; }
case "$AUTH_GATEWAY" in ""|closed) ;; *) echo '--auth-gateway takes "closed"'; exit 2 ;; esac
command -v bun >/dev/null || { echo "bun is required"; exit 2; }

# ---- the target: local only (judged before anything else is looked at or started) ------------
set -a; . "$ENV_FILE"; set +a
for v in API_URL DB_URL ANON_KEY SERVICE_ROLE_KEY; do
  [ -n "${!v:-}" ] || { echo "$v is missing in the env file"; exit 2; }
done
host_of() { bun -e 'console.log(new URL(process.argv[1]).hostname)' "$1"; }
for u in "$API_URL" "$DB_URL"; do
  h="$(host_of "$u")"
  case "$h" in localhost|127.0.0.1|::1|\[::1\]|host.docker.internal|*.localhost) ;; *)
    echo "refusing: $h is not on this machine"; exit 2 ;; esac
  case "$(echo "$u" | tr '[:upper:]' '[:lower:]')" in *insforge*) echo "refusing: the target looks like Insforge"; exit 2 ;; esac
done
command -v docker >/dev/null || { echo "docker is required"; exit 2; }
# "localhost" proves nothing (an SSH tunnel to a real server is 127.0.0.1 too): a container of THIS machine
# must publish the port of the API and of the database, or this script, which deletes users and buckets, stops
port_of() { bun -e 'const u = new URL(process.argv[1]); console.log(u.port || (u.protocol === "https:" ? 443 : u.protocol.startsWith("postgres") ? 5432 : 80))' "$1"; }
for u in "$API_URL" "$DB_URL"; do
  p="$(port_of "$u")"
  docker ps --format '{{.Ports}}' | grep -Eq ":${p}->[0-9]+/" ||
    { echo "refusing: no running docker container publishes port ${p} (an SSH tunnel to a real server looks the same)"; exit 2; }
done
# DB_URL with another user (same password)
db_url() { bun -e 'const u = new URL(process.env.DB_URL); u.username = process.argv[1]; console.log(u.toString())' "$1"; }
SRC_SUPER_PW="$(openssl rand -hex 8)"
SRC_URL="postgres://project_admin:rehearsal-project-admin@127.0.0.1:${SOURCE_PORT}/sourcedb"

WORK="${WORK:-${TMPDIR:-/tmp}/essentia-rehearsal-work}"
( umask 077; mkdir -p "$WORK" )
cleanup() {
  [ "$KEEP_WORK" = 1 ] || rm -rf "$WORK"
  docker rm -f essentia-rehearsal-dump >/dev/null 2>&1 || true
  [ "$KEEP_SOURCE" = 1 ] || docker rm -f essentia-rehearsal-source >/dev/null 2>&1 || true
}
trap cleanup EXIT

T0=$SECONDS; LAST=$SECONDS; TIMES=()
say() { local now=$SECONDS; [ -n "${CUR:-}" ] && TIMES+=("$((now - LAST))s  $CUR"); CUR="$*"; LAST=$now; echo; echo "== $*"; }
# runs a command that must succeed; shows only what is not a PASS line when it does not
checked() { local f="$WORK/check.txt"; "$@" >"$f" 2>&1 || { grep -v '^PASS' "$f"; echo "FAILED: $*"; exit 1; }
  echo "$(grep -c '^PASS' "$f") checks passed"; }
# runs a command that MUST exit with the given code (default 1) and prints what it said
expect_exit() { local want=$1; shift; local rc=0; "$@" >"$WORK/out.txt" 2>&1 || rc=$?
  [ "$rc" = "$want" ] || { cat "$WORK/out.txt"; echo "FAILED: expected exit $want, got $rc: $*"; exit 1; }
  grep -v '^  dropped\|^dump:\|WARNING kept' "$WORK/out.txt" | tail -4; }
sql_file() { # ROLE FILE [PREAMBLE]
  TARGET_DATABASE_URL="$(db_url "$1")" bun -e 'import { SQL } from "bun"; import { readFileSync } from "node:fs";
    const s = new SQL({ url: process.env.TARGET_DATABASE_URL!, max: 1 });
    await s.unsafe((process.argv[2] ?? "") + readFileSync(process.argv[1], "utf8")); await s.close()' "$2" "${3:-}"; }
scalar() { # ROLE SQL
  TARGET_DATABASE_URL="$(db_url "$1")" bun -e 'import { SQL } from "bun"; const s = new SQL({ url: process.env.TARGET_DATABASE_URL!, max: 1 });
    console.log(Object.values((await s.unsafe(process.argv[1]))[0] ?? {})[0]); await s.close()' "$2"; }

# ---- the source: PostgreSQL 15 made to look like Insforge -------------------------------------
seed_source() {
  say "source: PostgreSQL 15 stand-in with roles, default ACLs, extensions in public, auth.users, hostile data"
  docker rm -f essentia-rehearsal-source >/dev/null 2>&1 || true
  docker run -d --name essentia-rehearsal-source -e POSTGRES_PASSWORD="$SRC_SUPER_PW" -e POSTGRES_DB=sourcedb \
    -p "127.0.0.1:${SOURCE_PORT}:5432" postgres:15 >/dev/null
  # the image starts a temporary server, restarts it: ready twice means ready for good
  for _ in $(seq 90); do
    [ "$(docker logs essentia-rehearsal-source 2>&1 | grep -c 'ready to accept connections')" -ge 2 ] && break; sleep 1; done
  bun $M/rehearsal-source.ts --work "$WORK"
  docker exec -i essentia-rehearsal-source psql -U postgres -d sourcedb -v ON_ERROR_STOP=1 -q < "$WORK/source-admin.sql"
  docker exec -i -e PGPASSWORD=rehearsal-project-admin essentia-rehearsal-source psql -h 127.0.0.1 -U project_admin -d sourcedb -v ON_ERROR_STOP=1 -q -o /dev/null < "$WORK/source-owner.sql"
  echo "source: $(docker exec essentia-rehearsal-source psql -U postgres -d sourcedb -Atc 'select version()' | cut -c1-40)"
}

# ---- the target back to the stock image ----------------------------------------------------------
reset_target() {
  say "target: back to the stock state (public emptied, users and buckets deleted, storage policies and btree_gist dropped, the images' default ACLs reopened)"
  TARGET_DATABASE_URL="$(db_url supabase_admin)" bun -e 'import { SQL } from "bun"; import { WIPE_PUBLIC_SQL } from "./scripts/supabase-migration/restore-lib";
    const s = new SQL({ url: process.env.TARGET_DATABASE_URL!, max: 1 });
    await s.unsafe(WIPE_PUBLIC_SQL);
    // the four of storage-policies.sql and the three it used to create (a stack left by an earlier run); the wipe above
    // already took the three writes with get_user_role (they call it), the read and the former ones stay until here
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
  # users and buckets go through their own APIs (the foreign keys to auth.users are gone with public)
  TARGET_DATABASE_URL="$(db_url supabase_admin)" TARGET_SUPABASE_URL="$API_URL" SUPABASE_SERVICE_ROLE_KEY="$SERVICE_ROLE_KEY" \
    TARGET_SUPABASE_ANON_KEY="$ANON_KEY" bun $M/rehearsal-checks.ts reset
}

one_run() {
  local n=$1 DUMP="$WORK/dump.sql"
  local ADMIN_URL PG_URL; ADMIN_URL="$(db_url supabase_admin)"; PG_URL="$(db_url postgres)"
  export TARGET_SUPABASE_URL="$API_URL" SUPABASE_SERVICE_ROLE_KEY="$SERVICE_ROLE_KEY" TARGET_SUPABASE_ANON_KEY="$ANON_KEY"
  export SOURCE_DATABASE_URL="$SRC_URL"
  echo; echo "################ RUN $n of $RUNS"
  reset_target

  say "dump: pg_dump 17.6 in a container, public only, no owners, privileges kept, plain INSERTs"
  PGPASSWORD=rehearsal-project-admin docker run --rm --name essentia-rehearsal-dump --add-host=host.docker.internal:host-gateway -e PGPASSWORD postgres:17.6 \
    pg_dump --host host.docker.internal --port "$SOURCE_PORT" --username project_admin --dbname sourcedb \
    --schema=public --no-owner --inserts --rows-per-insert=200 > "$DUMP"
  chmod 600 "$DUMP"; echo "dump: $(wc -c < "$DUMP") bytes, $(grep -c '^INSERT' "$DUMP") INSERT statements"

  say "prepare-target.sql as supabase_admin, twice (the second must change nothing)"
  sql_file supabase_admin $M/prepare-target.sql; sql_file supabase_admin $M/prepare-target.sql

  say "users: export (source, read only), plan, import through the admin API, twice, then the anonymous user by SQL"
  bun $M/export-users.ts --users-out "$WORK/users.json" --refs-out "$WORK/refs.json" --overwrite
  bun $M/import-users.ts --users "$WORK/users.json" --refs "$WORK/refs.json" | tail -4
  bun $M/import-users.ts --users "$WORK/users.json" --refs "$WORK/refs.json" --apply | grep '^created'
  bun $M/import-users.ts --users "$WORK/users.json" --refs "$WORK/refs.json" --apply | grep '^created'
  TARGET_DATABASE_URL="$PG_URL" bun $M/import-users.ts --users "$WORK/users.json" --refs "$WORK/refs.json" --mode sql --apply | tail -1
  TARGET_DATABASE_URL="$ADMIN_URL" checked bun $M/rehearsal-checks.ts users --users "$WORK/users.json" --passwords "$WORK/passwords.txt"
  say "users: the importer refuses, before writing, an id or an address the target holds under another one and a malformed hash"
  TARGET_DATABASE_URL="$ADMIN_URL" checked bun $M/rehearsal-checks.ts refusals --users "$WORK/users.json" --refs "$WORK/refs.json"

  say "restore as postgres: dry run, apply, then the guards (non-empty, wipe without data-loss flag, a failure halfway) and a real wipe"
  export TARGET_DATABASE_URL="$PG_URL"
  bun $M/restore.ts --dump "$DUMP" | tail -2
  bun $M/restore.ts --dump "$DUMP" --apply | tail -3
  say "restore guards"
  local before; before="$(scalar postgres 'select count(*) from public.bookings')"
  expect_exit 1 bun $M/restore.ts --dump "$DUMP" --apply
  expect_exit 1 bun $M/restore.ts --dump "$DUMP" --apply --wipe --confirm postgres
  cp "$DUMP" "$WORK/dump-bad.sql"; printf "\nINSERT INTO public.coupons (id, code) VALUES (gen_random_uuid(), 'a-secret-in-row-data');\n" >> "$WORK/dump-bad.sql"
  expect_exit 1 bun $M/restore.ts --dump "$WORK/dump-bad.sql" --apply --wipe --confirm postgres --allow-data-loss
  grep -q 'a-secret-in-row-data' "$WORK/out.txt" && { echo "FAILED: a failed statement printed its row data"; exit 1; }
  [ "$(scalar postgres 'select count(*) from public.bookings')" = "$before" ] || { echo "FAILED: the failed wipe did not roll back"; exit 1; }
  echo "the failure halfway rolled back: bookings still $before"
  expect_exit 1 env TARGET_DATABASE_URL="$ADMIN_URL" bun $M/restore.ts --dump "$DUMP" --apply --wipe --confirm postgres --allow-data-loss
  bun $M/restore.ts --dump "$DUMP" --apply --wipe --confirm postgres --allow-data-loss | tail -3

  say "storage-policies.sql (before the import: its privacy proof needs them), import-storage, rewrite-urls.sql (twice)"
  sql_file supabase_admin $M/storage-policies.sql
  bun $M/import-storage.ts --dir "$WORK/storage" --manifest "$WORK/storage/objects.json" --buckets "$WORK/storage/buckets.json" --apply | tail -5
  local PRE="SET app.old_base = 'https://abc123.eu-central.insforge.app'; SET app.new_base = '$API_URL';"
  sql_file postgres $M/rewrite-urls.sql "$PRE"; sql_file postgres $M/rewrite-urls.sql "$PRE"

  say "parity (rows, content hashes, privileges role by role, RLS, policies, constraints, indexes, function bodies, triggers, default ACLs, the old file host)"
  export TARGET_DATABASE_URL="$ADMIN_URL"
  bun $M/parity.ts --content --old-host abc123.eu-central.insforge.app

  say "privilege smoke test: SQL as anon/authenticated/service_role, then HTTP through the gateway"
  if [ -n "$AUTH_GATEWAY" ]; then
    checked bun $M/rehearsal-checks.ts smoke --passwords "$WORK/passwords.txt" --auth-gateway "$AUTH_GATEWAY"
  else
    checked bun $M/rehearsal-checks.ts smoke --passwords "$WORK/passwords.txt"
  fi
  say "parity again, after the smoke test"
  bun $M/parity.ts --content --old-host abc123.eu-central.insforge.app | tail -3

  if [ "$INJECT" = 1 ] && [ "$n" = 1 ]; then
    say "parity must SEE each difference put into the target"
    bun $M/rehearsal-checks.ts inject
  fi
  say "run $n finished"; CUR=""
}

seed_source
for n in $(seq "$RUNS"); do
  RS=$SECONDS; one_run "$n"; echo "RUN $n: $((SECONDS - RS))s, parity green"
done
echo; echo "timings (last run's steps shown with every step of the script):"; printf '  %s\n' "${TIMES[@]}"
echo "ALL $RUNS RUNS GREEN in $((SECONDS - T0))s"
