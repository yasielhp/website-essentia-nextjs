/**
 * The rehearsal's checks against the RESTORED TARGET (rehearsal.sh calls them;
 * nothing else does). Three commands:
 *
 *   users  --users users.json --passwords passwords.txt
 *     Every imported user has her id, her hash byte for byte (read BEFORE any
 *     sign-in: GoTrue could rehash on login), a confirmed address, her email
 *     identity; the anonymous user exists; each can SIGN IN with the original
 *     password through /auth/v1/token, a wrong password is refused, and the hash
 *     is still the same afterwards.
 *
 *   smoke [--passwords passwords.txt] [--auth-gateway closed]
 *     The privilege smoke test, the way PostgREST enforces it. The biggest risk
 *     of the whole move is that Supabase's default privileges leave a table
 *     writable or a function executable with the public key, and nothing else in
 *     the repository would see it. Part 1 (SQL): inside a transaction that is
 *     always rolled back, `SET LOCAL ROLE anon | authenticated | service_role`
 *     and try the writes and the function calls. Part 2 (HTTP): the same through
 *     the gateway with the public key and the service key. Every refusal has a
 *     POSITIVE CONTROL next to it (an open table is writable, the service key is
 *     allowed), and a refusal must be the privilege error itself (SQLSTATE
 *     42501, HTTP 401/403 with that code), never a 404 or PGRST205 (a stale
 *     schema cache looks "closed" and is not). It writes nothing that stays: SQL
 *     cases roll back, the HTTP writes are deleted, and no case consumes a
 *     sequence (a sequence does not roll back, and parity compares them). With
 *     --passwords, part 3 signs in as a staff and a client account through GoTrue
 *     and calls PostgREST with THEIR tokens: the policies read auth.uid() from a
 *     real JWT (the SQL cases set the claim by hand and cannot prove that); and it
 *     writes bucket `events` through the Storage API with an administrator's, a
 *     staff account's and a client's token and with the public key: the first two
 *     may insert, overwrite and delete, the others are refused by the row level
 *     security itself and what they aimed at is untouched (storage-policies.sql:
 *     writes need public.profiles role admin or staff).
 *     With --auth-gateway closed, part 4 proves what the plan's phase 1 sets: the
 *     gateway admits ONLY the service key to /auth/v1/* (the public key, a user's
 *     token alone and no key at all are refused by the gateway itself on the
 *     sign-in, sign-up, recovery, one-time-code, magic-link, user, settings and
 *     verify routes, a different refusal from GoTrue's own) and the service key
 *     gets through to GoTrue. A stack that has no such rule (a local Supabase
 *     CLI's, whose gateway has no key rule at all) FAILS it, which is the point:
 *     ask for it only against a stack set up the way the VPS's must be.
 *
 *     Every sign-in this file makes sends the SERVICE key as the `apikey` and the
 *     public key as the bearer, which is what the app's server does
 *     (`app/lib/auth-client.ts`); PostgREST and Storage calls keep the public key.
 *
 *   refusals --users users.json --refs refs.json
 *     Run AFTER the users were imported. The importer, given a users file that
 *     clashes with what the target now holds, must refuse BEFORE writing anything
 *     and say which FIELD: (a) the id of a user that is there with another
 *     address (`id`), (b) the address of a user that is there under another id
 *     (`email`), (c) a hash that is not a 60-character bcrypt hash
 *     (`password_hash`). Each exits 1, leaves the target's account count
 *     unchanged and prints neither the hash nor the address in full.
 *
 *   reset
 *     Deletes EVERY auth user and EVERY bucket of the target through their APIs
 *     (rehearsal.sh does it before each run, so each starts from scratch). It
 *     refuses a URL that is not on this machine.
 *
 *   inject
 *     Parity must SEE what goes wrong: one difference at a time is put into the
 *     target (a grant to anon, a dropped policy, a changed function body, a
 *     dropped exclusion constraint, a reopened default ACL, a column privilege,
 *     ...), parity.ts must exit 1 and name it, the difference is undone, and
 *     parity must be green again before the next one. Needs SOURCE_DATABASE_URL
 *     too and a target that is at parity when it starts.
 *
 *   TARGET_DATABASE_URL=postgres://supabase_admin:...@127.0.0.1:PORT/postgres \
 *   TARGET_SUPABASE_URL=http://127.0.0.1:PORT SUPABASE_SERVICE_ROLE_KEY=... TARGET_SUPABASE_ANON_KEY=... \
 *     bun scripts/supabase-migration/rehearsal-checks.ts users|smoke|inject|reset [options]
 *
 * Prints no key and no hash. The table names are those of rehearsal-source.ts.
 */
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { connectBun, scrubSecrets, type Db } from "./db";

const ADMIN = "00000001-aaaa-4aaa-8aaa-000000000001";
const STAFF = "00000002-aaaa-4aaa-8aaa-000000000002";
const CLIENT = "00000005-aaaa-4aaa-8aaa-000000000005";
const PRIVILEGE_ERROR = "42501";

type Outcome = "allowed" | "denied";
interface SqlCase {
  name: string;
  role: "anon" | "authenticated" | "service_role";
  sub?: string;
  sql: string;
  expect: Outcome | { rows: number };
}

const call = (fn: string, args: string) => `SELECT public.${fn}(${args})`;
const RESERVE = `gen_random_uuid(), gen_random_uuid(), 'a@b.c', 1000, 100, 900`;
const UPSERT = `'x@y.z', 'a', 'b', NULL, 'en', NULL, true, true, true`;

export const SQL_CASES: SqlCase[] = [
  // anon: what the source lets it do, and only that
  {
    name: "anon reads the table left open (positive control)",
    role: "anon",
    sql: "SELECT count(*) FROM public.races",
    expect: "allowed",
  },
  {
    name: "anon writes the table left open (positive control)",
    role: "anon",
    sql: "INSERT INTO public.races (title) VALUES ('probe')",
    expect: "allowed",
  },
  {
    name: "anon cannot INSERT coupons",
    role: "anon",
    sql: "INSERT INTO public.coupons (code, discount_type, discount_value) VALUES ('ZZZ', 'fixed', 1)",
    expect: "denied",
  },
  {
    name: "anon cannot UPDATE promo_windows",
    role: "anon",
    sql: "UPDATE public.promo_windows SET enabled = false",
    expect: "denied",
  },
  {
    name: "anon cannot DELETE bookings",
    role: "anon",
    sql: "DELETE FROM public.bookings",
    expect: "denied",
  },
  {
    name: "anon cannot TRUNCATE bookings",
    role: "anon",
    sql: "TRUNCATE public.bookings",
    expect: "denied",
  },
  {
    name: "anon cannot INSERT bookings",
    role: "anon",
    sql: "INSERT INTO public.bookings (status) VALUES ('draft')",
    expect: "denied",
  },
  {
    name: "anon sees no coupon (RLS on, no policy)",
    role: "anon",
    sql: "SELECT id FROM public.coupons",
    expect: { rows: 0 },
  },
  {
    name: "anon sees no booking (RLS)",
    role: "anon",
    sql: "SELECT id FROM public.bookings",
    expect: { rows: 0 },
  },
  {
    name: "anon sees the published posts (policy, positive control)",
    role: "anon",
    sql: "SELECT slug FROM public.blog_posts",
    expect: "allowed",
  },
  {
    name: "anon cannot reserve_coupon",
    role: "anon",
    sql: call("reserve_coupon", RESERVE),
    expect: "denied",
  },
  {
    name: "anon cannot release_coupon_use",
    role: "anon",
    sql: call("release_coupon_use", "gen_random_uuid()"),
    expect: "denied",
  },
  {
    name: "anon cannot upsert_contact",
    role: "anon",
    sql: call("upsert_contact", UPSERT),
    expect: "denied",
  },
  {
    name: "anon cannot check_email_role",
    role: "anon",
    sql: call("check_email_role", "'admin@example.test'"),
    expect: "denied",
  },
  {
    name: "anon cannot get_user_role",
    role: "anon",
    sql: call("get_user_role", "gen_random_uuid()"),
    expect: "denied",
  },
  {
    name: "anon can call booking_slot (no ACL on the source: PUBLIC executes)",
    role: "anon",
    sql: call("booking_slot", "'2026-12-01', '10:00', '60'"),
    expect: "allowed",
  },
  {
    name: "anon cannot create a table in public",
    role: "anon",
    sql: "CREATE TABLE public.zz_anon (x int)",
    expect: "denied",
  },
  // authenticated
  {
    name: "authenticated can get_user_role (granted on the source)",
    role: "authenticated",
    sql: call("get_user_role", `'${ADMIN}'`),
    expect: "allowed",
  },
  {
    name: "authenticated cannot reserve_coupon",
    role: "authenticated",
    sql: call("reserve_coupon", RESERVE),
    expect: "denied",
  },
  {
    name: "authenticated cannot upsert_contact",
    role: "authenticated",
    sql: call("upsert_contact", UPSERT),
    expect: "denied",
  },
  {
    name: "authenticated cannot INSERT bookings",
    role: "authenticated",
    sql: "INSERT INTO public.bookings (status) VALUES ('draft')",
    expect: "denied",
  },
  {
    name: "authenticated cannot UPDATE coupons",
    role: "authenticated",
    sql: "UPDATE public.coupons SET active = true",
    expect: "denied",
  },
  {
    name: "authenticated (admin token) reads every booking through its policy",
    role: "authenticated",
    sub: ADMIN,
    sql: "SELECT id FROM public.bookings",
    expect: { rows: 303 },
  },
  {
    name: "authenticated (a client with no booking) reads none",
    role: "authenticated",
    sub: CLIENT,
    sql: "SELECT id FROM public.bookings",
    expect: { rows: 0 },
  },
  {
    name: "authenticated may UPDATE profiles.last_name (column grant, positive control)",
    role: "authenticated",
    sub: ADMIN,
    sql: `UPDATE public.profiles SET last_name = 'Zed' WHERE id = '${ADMIN}'`,
    expect: "allowed",
  },
  {
    name: "authenticated may not UPDATE profiles.email (no column grant)",
    role: "authenticated",
    sub: ADMIN,
    sql: `UPDATE public.profiles SET email = 'x@y.z' WHERE id = '${ADMIN}'`,
    expect: "denied",
  },
  {
    name: "authenticated may not UPDATE profiles.role (no column grant)",
    role: "authenticated",
    sub: ADMIN,
    sql: `UPDATE public.profiles SET role = 'client' WHERE id = '${ADMIN}'`,
    expect: "denied",
  },
  // service_role: it owned everything on the source
  {
    name: "service_role INSERTs coupons",
    role: "service_role",
    sql: "INSERT INTO public.coupons (code, discount_type, discount_value) VALUES ('ZZZ', 'fixed', 1)",
    expect: "allowed",
  },
  {
    name: "service_role reads every coupon (BYPASSRLS)",
    role: "service_role",
    sql: "SELECT id FROM public.coupons",
    expect: { rows: 3 },
  },
  {
    name: "service_role runs release_coupon_use",
    role: "service_role",
    sql: call("release_coupon_use", "gen_random_uuid()"),
    expect: "allowed",
  },
  {
    name: "service_role runs upsert_contact",
    role: "service_role",
    sql: call("upsert_contact", UPSERT),
    expect: "allowed",
  },
  {
    name: "service_role runs reserve_coupon",
    role: "service_role",
    sql: "SELECT public.reserve_coupon((SELECT id FROM public.coupons LIMIT 1), (SELECT id FROM public.bookings WHERE status = 'pending' LIMIT 1 OFFSET 5), 'a@b.c', 5000, 500, 4500)",
    expect: "allowed",
  },
  {
    name: "service_role may use a sequence (asked, not consumed: a sequence does not roll back)",
    role: "service_role",
    sql: "SELECT 1 WHERE has_sequence_privilege('service_role', 'public.auth_events_id_seq', 'USAGE') AND has_sequence_privilege('service_role', 'public.auth_events_id_seq', 'UPDATE')",
    expect: { rows: 1 },
  },
];

class Rollback extends Error {}

async function runSql(url: string): Promise<string[]> {
  const db = await connectBun(url);
  const failures: string[] = [];
  try {
    for (const c of SQL_CASES) {
      let outcome = "";
      let rows = 0;
      try {
        await db.transaction(async (tx) => {
          await tx.query(`SET LOCAL ROLE ${c.role}`);
          if (c.sub)
            await tx.query(
              `SELECT set_config('request.jwt.claim.sub', '${c.sub}', true)`,
            );
          try {
            rows = (await tx.query(c.sql)).length;
            outcome = "allowed";
          } catch (error) {
            const code =
              (error as { errno?: string; code?: string }).errno ??
              (error as { code?: string }).code ??
              "";
            outcome =
              code === PRIVILEGE_ERROR
                ? "denied"
                : `error ${code}: ${(error as Error).message.slice(0, 80)}`;
          }
          throw new Rollback();
        });
      } catch (error) {
        if (!(error instanceof Rollback)) throw error;
      }
      const ok =
        typeof c.expect === "string"
          ? outcome === c.expect
          : outcome === "allowed" && rows === c.expect.rows;
      const wanted =
        typeof c.expect === "string" ? c.expect : `${c.expect.rows} rows`;
      const got =
        typeof c.expect === "string" || outcome !== "allowed"
          ? outcome
          : `${rows} rows`;
      console.log(
        `${ok ? "PASS" : "FAIL"}  sql   ${c.name} (${wanted}${ok ? "" : `, got ${got}`})`,
      );
      if (!ok) failures.push(c.name);
    }
    // what was created after prepare-target.sql must be born closed, for both owners
    for (const owner of ["postgres", "supabase_admin"]) {
      const probe = `zz_probe_${owner}`;
      let line = "";
      try {
        await db.transaction(async (tx) => {
          await tx.query(`SET LOCAL ROLE ${owner}`);
          await tx.query(
            `CREATE TABLE public.${probe} (id serial PRIMARY KEY)`,
          );
          await tx.query(
            `CREATE FUNCTION public.${probe}() RETURNS int LANGUAGE sql AS 'SELECT 1'`,
          );
          const r = (
            await tx.query(
              `SELECT has_table_privilege('anon', 'public.${probe}', 'SELECT') OR has_table_privilege('authenticated', 'public.${probe}', 'INSERT') AS table_open,
                      has_function_privilege('anon', 'public.${probe}()', 'EXECUTE') OR has_function_privilege('authenticated', 'public.${probe}()', 'EXECUTE') AS fn_open,
                      has_table_privilege('service_role', 'public.${probe}', 'SELECT') AS service_ok`,
            )
          )[0];
          line = `${r.table_open ? "OPEN" : "closed"} table, ${r.fn_open ? "OPEN" : "closed"} function, service_role ${r.service_ok ? "reads" : "CANNOT read"}`;
          if (r.table_open || r.fn_open || !r.service_ok)
            failures.push(`new objects of ${owner}: ${line}`);
          throw new Rollback();
        });
      } catch (error) {
        if (!(error instanceof Rollback)) throw error;
      }
      const bad = line.includes("OPEN") || line.includes("CANNOT");
      console.log(
        `${bad ? "FAIL" : "PASS"}  sql   a table and a function created by ${owner} now: ${line}`,
      );
    }
  } finally {
    await db.close();
  }
  return failures;
}

interface HttpCase {
  name: string;
  key: "anon" | "service";
  method: string;
  path: string;
  body?: unknown;
  /** "denied" = 401 or 403 with the privilege error; "ok" = 2xx. */
  expect: "denied" | "ok";
}

export const HTTP_CASES: HttpCase[] = [
  {
    name: "service reads coupons (the schema cache is fresh: not a 404)",
    key: "service",
    method: "GET",
    path: "/rest/v1/coupons?select=id&limit=1",
    expect: "ok",
  },
  {
    name: "anon reads coupons (RLS: 200, empty)",
    key: "anon",
    method: "GET",
    path: "/rest/v1/coupons?select=id&limit=1",
    expect: "ok",
  },
  {
    name: "anon POSTs coupons",
    key: "anon",
    method: "POST",
    path: "/rest/v1/coupons",
    body: { code: "ZZZ", discount_type: "fixed", discount_value: 1 },
    expect: "denied",
  },
  {
    name: "anon PATCHes promo_windows",
    key: "anon",
    method: "PATCH",
    path: "/rest/v1/promo_windows?id=eq.1",
    body: { enabled: false },
    expect: "denied",
  },
  {
    name: "anon DELETEs bookings",
    key: "anon",
    method: "DELETE",
    path: "/rest/v1/bookings?id=eq.b0000000-0000-4000-8000-000000000001",
    expect: "denied",
  },
  {
    name: "anon POSTs bookings",
    key: "anon",
    method: "POST",
    path: "/rest/v1/bookings",
    body: { status: "draft" },
    expect: "denied",
  },
  {
    name: "anon reads published posts (policy, positive control)",
    key: "anon",
    method: "GET",
    path: "/rest/v1/blog_posts?select=slug&limit=2",
    expect: "ok",
  },
  {
    name: "anon POSTs the table left open (positive control)",
    key: "anon",
    method: "POST",
    path: "/rest/v1/races",
    body: { title: "http-probe" },
    expect: "ok",
  },
  {
    name: "anon calls rpc reserve_coupon",
    key: "anon",
    method: "POST",
    path: "/rest/v1/rpc/reserve_coupon",
    body: {
      p_coupon_id: "c0000000-0000-4000-8000-000000000001",
      p_booking_id: "b0000000-0000-4000-8000-000000000003",
      p_email: "a@b.c",
      p_list_cents: 1000,
      p_discount_cents: 100,
      p_final_cents: 900,
    },
    expect: "denied",
  },
  {
    name: "anon calls rpc upsert_contact",
    key: "anon",
    method: "POST",
    path: "/rest/v1/rpc/upsert_contact",
    body: {
      p_email: "x@y.z",
      p_first_name: "a",
      p_last_name: "b",
      p_phone: null,
      p_language: "en",
      p_gender: null,
      p_newsletter: true,
      p_whatsapp: true,
      p_whatsapp_marketing: true,
    },
    expect: "denied",
  },
  {
    name: "anon calls rpc booking_slot (PUBLIC, positive control)",
    key: "anon",
    method: "POST",
    path: "/rest/v1/rpc/booking_slot",
    body: { p_date: "2026-12-01", p_time: "10:00", p_duration: "60" },
    expect: "ok",
  },
  {
    name: "service calls rpc release_coupon_use",
    key: "service",
    method: "POST",
    path: "/rest/v1/rpc/release_coupon_use",
    body: { p_booking_id: "b0000000-0000-4000-8000-000000000003" },
    expect: "ok",
  },
  {
    name: "service calls rpc upsert_contact",
    key: "service",
    method: "POST",
    path: "/rest/v1/rpc/upsert_contact",
    body: {
      p_email: "http-probe@example.test",
      p_first_name: "a",
      p_last_name: "b",
      p_phone: null,
      p_language: "en",
      p_gender: null,
      p_newsletter: true,
      p_whatsapp: true,
      p_whatsapp_marketing: true,
    },
    expect: "ok",
  },
  {
    name: "service POSTs coupons",
    key: "service",
    method: "POST",
    path: "/rest/v1/coupons",
    body: { code: "HTTPPROBE", discount_type: "fixed", discount_value: 100 },
    expect: "ok",
  },
];

async function runHttp(
  base: string,
  keys: { anon: string; service: string },
): Promise<string[]> {
  const failures: string[] = [];
  const send = (c: Pick<HttpCase, "key" | "method" | "path" | "body">) =>
    fetch(`${base}${c.path}`, {
      method: c.method,
      headers: {
        apikey: keys[c.key],
        Authorization: `Bearer ${keys[c.key]}`,
        "Content-Type": "application/json",
        Prefer: "return=minimal",
      },
      ...(c.body === undefined ? {} : { body: JSON.stringify(c.body) }),
    });
  for (const c of HTTP_CASES) {
    const res = await send(c);
    const text = await res.text();
    const denied =
      (res.status === 401 || res.status === 403) &&
      text.includes(PRIVILEGE_ERROR);
    const ok =
      c.expect === "denied" ? denied : res.status >= 200 && res.status < 300;
    console.log(
      `${ok ? "PASS" : "FAIL"}  http  ${c.name} (HTTP ${res.status}${ok ? "" : `, wanted ${c.expect}: ${text.slice(0, 80)}`})`,
    );
    if (!ok) failures.push(c.name);
  }
  // clean up what the HTTP writes left: the probe coupon and contact (service key), the probe row (service key)
  for (const path of [
    "/rest/v1/coupons?code=eq.HTTPPROBE",
    "/rest/v1/contacts?email=eq.http-probe@example.test",
    "/rest/v1/races?title=eq.http-probe",
  ]) {
    await send({ key: "service", method: "DELETE", path });
  }
  const signup = await fetch(`${base}/auth/v1/signup`, {
    method: "POST",
    headers: { apikey: keys.anon, "Content-Type": "application/json" },
    body: JSON.stringify({
      email: "nobody@example.test",
      password: "Whatever-123-xx",
    }),
  });
  const closed = signup.status === 422 || signup.status === 403;
  console.log(
    `${closed ? "PASS" : "FAIL"}  http  public sign-up is refused (HTTP ${signup.status})`,
  );
  if (!closed) failures.push("sign-up is open");
  return failures;
}

/**
 * The headers of a call to GoTrue as the app's server makes it
 * (`app/lib/auth-client.ts`): the SERVICE key is the `apikey`, which is what a
 * gateway that admits only the service role to /auth/v1/* looks at, and the
 * bearer is still the public key.
 */
export function gotrueHeaders(keys: {
  anon: string;
  service: string;
}): Record<string, string> {
  return {
    apikey: keys.service,
    Authorization: `Bearer ${keys.anon}`,
    "Content-Type": "application/json",
  };
}

/* ----------------------------------------- the gateway admits only the service key */

/** The gateway's own refusals (Kong's wording; any gateway's body has no GoTrue `code`). */
export const GATEWAY_REFUSAL = {
  publicKey: { status: 403, message: "You cannot consume this service" },
  noKey: { status: 401, message: "No API key found in request" },
} as const;

/**
 * What a closed gateway must do on /auth/v1/*, asked of the real stack: the
 * public key, a user's token with no key and no key at all are each refused by
 * the GATEWAY (a body with a `message` and no GoTrue `code`) on every route the
 * site's flows or an attacker could use, and the service key is let through to
 * GoTrue (its answer carries GoTrue's own codes). Uses a made-up address and
 * password: nothing is created, no mail is sent, no account is touched.
 */
async function runAuthGateway(
  base: string,
  keys: { anon: string; service: string },
): Promise<string[]> {
  const failures: string[] = [];
  const email = "gateway-probe@example.test";
  const routes: {
    name: string;
    method: string;
    path: string;
    body?: unknown;
  }[] = [
    { name: "settings", method: "GET", path: "/auth/v1/settings" },
    {
      name: "password grant",
      method: "POST",
      path: "/auth/v1/token?grant_type=password",
      body: { email, password: "Whatever-123-xx" },
    },
    {
      name: "refresh grant",
      method: "POST",
      path: "/auth/v1/token?grant_type=refresh_token",
      body: { refresh_token: "xxxxxxxxxxxx" },
    },
    {
      name: "sign-up",
      method: "POST",
      path: "/auth/v1/signup",
      body: { email, password: "Whatever-123-xx" },
    },
    {
      name: "recover",
      method: "POST",
      path: "/auth/v1/recover",
      body: { email },
    },
    { name: "otp", method: "POST", path: "/auth/v1/otp", body: { email } },
    {
      name: "magiclink",
      method: "POST",
      path: "/auth/v1/magiclink",
      body: { email },
    },
    { name: "user", method: "GET", path: "/auth/v1/user" },
    {
      name: "verify (a code)",
      method: "POST",
      path: "/auth/v1/verify",
      body: { type: "recovery", email, token: "000000" },
    },
    {
      name: "verify (a link)",
      method: "GET",
      path: "/auth/v1/verify?token=x&type=recovery",
    },
    {
      name: "authorize",
      method: "GET",
      path: "/auth/v1/authorize?provider=github",
    },
    { name: "callback", method: "GET", path: "/auth/v1/callback" },
  ];
  const ask = async (
    route: (typeof routes)[number],
    headers: Record<string, string>,
  ) => {
    const res = await fetch(`${base}${route.path}`, {
      method: route.method,
      headers: {
        ...headers,
        ...(route.body === undefined
          ? {}
          : { "Content-Type": "application/json" }),
      },
      redirect: "manual",
      ...(route.body === undefined ? {} : { body: JSON.stringify(route.body) }),
    });
    const text = await res.text();
    let body: Record<string, unknown> | null = null;
    try {
      body = JSON.parse(text) as Record<string, unknown>;
    } catch {
      body = null;
    }
    return { status: res.status, body };
  };
  const refusedBy = (
    got: { status: number; body: Record<string, unknown> | null },
    want: { status: number; message: string },
  ) =>
    got.status === want.status &&
    got.body?.message === want.message &&
    got.body?.code === undefined &&
    got.body?.error_code === undefined;
  for (const route of routes) {
    const asPublic = await ask(route, {
      apikey: keys.anon,
      Authorization: `Bearer ${keys.anon}`,
    });
    const asToken = await ask(route, {
      Authorization: `Bearer ${keys.anon}`,
    });
    const asNone = await ask(route, {});
    const ok =
      refusedBy(asPublic, GATEWAY_REFUSAL.publicKey) &&
      refusedBy(asToken, GATEWAY_REFUSAL.noKey) &&
      refusedBy(asNone, GATEWAY_REFUSAL.noKey);
    console.log(
      `${ok ? "PASS" : "FAIL"}  gateway ${route.name}: the public key, a bearer alone and no key are refused by the gateway (HTTP ${asPublic.status}, ${asToken.status}, ${asNone.status})`,
    );
    if (!ok) failures.push(`gateway ${route.name}`);
  }
  // The service key is let through: GoTrue answers, in its own words. The
  // password grant for an address nobody has is its `invalid_credentials`.
  const grant = await ask(routes[1]!, gotrueHeaders(keys));
  const through =
    grant.status === 400 && grant.body?.error_code === "invalid_credentials";
  console.log(
    `${through ? "PASS" : "FAIL"}  gateway the service key reaches GoTrue (HTTP ${grant.status}, ${String(grant.body?.error_code ?? grant.body?.message ?? "")})`,
  );
  if (!through) failures.push("the service key does not reach GoTrue");
  const settings = await ask(routes[0]!, gotrueHeaders(keys));
  const read =
    settings.status === 200 && settings.body?.disable_signup === true;
  console.log(
    `${read ? "PASS" : "FAIL"}  gateway the service key reads GoTrue's settings, and public sign-up is off there (HTTP ${settings.status})`,
  );
  if (!read) failures.push("settings");
  // Positive controls for the other two services: the gateway's rule is on
  // /auth/v1/* only.
  // A table, not the root: on the VPS's gateway (Kong 3.9.3, Coolify's template
  // of 2026-11-16) the OpenAPI root `/rest/v1/` is admin only and answers the
  // public key 403, as it should. `service_settings` is readable by everybody
  // (its active rows), so this is the route a real query takes.
  const rest = await fetch(
    `${base}/rest/v1/service_settings?select=id&limit=1`,
    {
      headers: { apikey: keys.anon, Authorization: `Bearer ${keys.anon}` },
    },
  );
  console.log(
    `${rest.status === 200 ? "PASS" : "FAIL"}  gateway PostgREST still answers the public key (HTTP ${rest.status})`,
  );
  if (rest.status !== 200) failures.push("PostgREST with the public key");
  const bucket = await fetch(`${base}/storage/v1/bucket`, {
    headers: { apikey: keys.anon, Authorization: `Bearer ${keys.anon}` },
  });
  console.log(
    `${bucket.status === 200 ? "PASS" : "FAIL"}  gateway Storage still answers the public key (HTTP ${bucket.status})`,
  );
  if (bucket.status !== 200) failures.push("Storage with the public key");
  return failures;
}

/* -------------------------------------------------- real tokens through HTTP */

async function runTokens(
  base: string,
  keys: { anon: string; service: string },
  passwordsFile: string,
): Promise<string[]> {
  const anonKey = keys.anon;
  const failures: string[] = [];
  const accounts = new Map(
    readFileSync(passwordsFile, "utf8")
      .trim()
      .split("\n")
      .map((l) => l.split("\t"))
      .map((p) => [p[0], { email: p[1], password: p[2] }] as const),
  );
  const token = async (id: string): Promise<string> => {
    const a = accounts.get(id);
    if (!a)
      throw new Error(
        `no password for ${id.slice(0, 8)} in the passwords file`,
      );
    const res = await fetch(`${base}/auth/v1/token?grant_type=password`, {
      method: "POST",
      headers: gotrueHeaders(keys),
      body: JSON.stringify({
        email: a.email.toLowerCase(),
        password: a.password,
      }),
    });
    return String(
      ((await res.json()) as { access_token?: string }).access_token ?? "",
    );
  };
  const [admin, staff, client] = [
    await token(ADMIN),
    await token(STAFF),
    await token(CLIENT),
  ];
  const call = (jwt: string, method: string, path: string, body?: unknown) =>
    fetch(`${base}${path}`, {
      method,
      headers: {
        apikey: anonKey,
        Authorization: `Bearer ${jwt}`,
        "Content-Type": "application/json",
        Prefer: "count=exact",
      },
      ...(body === undefined ? {} : { body: JSON.stringify(body) }),
    });
  const check = (ok: boolean, name: string, detail: string) => {
    console.log(`${ok ? "PASS" : "FAIL"}  token ${name} (${detail})`);
    if (!ok) failures.push(name);
  };
  const total = (r: Response) =>
    Number(r.headers.get("content-range")?.split("/")[1] ?? "-1");

  const a = await call(admin, "GET", "/rest/v1/bookings?select=id&limit=1");
  check(
    (a.status === 200 || a.status === 206) && total(a) === 303,
    "a staff token reads every booking through the policy that calls auth.uid() and get_user_role",
    `HTTP ${a.status}, ${total(a)} rows`,
  );
  const c = await call(client, "GET", "/rest/v1/bookings?select=id&limit=1");
  check(
    c.status === 200 && total(c) === 0,
    "a client token (no booking) reads none",
    `HTTP ${c.status}, ${total(c)} rows`,
  );
  const own = await call(
    client,
    "GET",
    `/rest/v1/profiles?select=id&id=eq.${CLIENT}`,
  );
  check(
    own.status === 200 && total(own) === 1,
    "a client token reads her own profile (id = auth.uid())",
    `HTTP ${own.status}, ${total(own)} rows`,
  );
  const other = await call(
    client,
    "GET",
    `/rest/v1/profiles?select=id&id=eq.${ADMIN}`,
  );
  check(
    other.status === 200 && total(other) === 0,
    "and not somebody else's",
    `HTTP ${other.status}, ${total(other)} rows`,
  );
  const role = await call(admin, "POST", "/rest/v1/rpc/get_user_role", {
    user_id: ADMIN,
  });
  check(
    role.status === 200 && (await role.text()).includes("admin"),
    "a staff token may call get_user_role (granted to authenticated)",
    `HTTP ${role.status}`,
  );
  for (const [name, res] of [
    [
      "a client token cannot call reserve_coupon",
      await call(client, "POST", "/rest/v1/rpc/reserve_coupon", {
        p_coupon_id: "c0000000-0000-4000-8000-000000000001",
        p_booking_id: "b0000000-0000-4000-8000-000000000003",
        p_email: "a@b.c",
        p_list_cents: 1000,
        p_discount_cents: 100,
        p_final_cents: 900,
      }),
    ],
    [
      "a client token cannot POST coupons",
      await call(client, "POST", "/rest/v1/coupons", {
        code: "ZZZ",
        discount_type: "fixed",
        discount_value: 1,
      }),
    ],
    [
      "a staff token cannot POST coupons either (only the service key writes them)",
      await call(admin, "POST", "/rest/v1/coupons", {
        code: "ZZZ",
        discount_type: "fixed",
        discount_value: 1,
      }),
    ],
    [
      "a client token cannot make herself admin (no column privilege on profiles.role)",
      await call(client, "PATCH", `/rest/v1/profiles?id=eq.${CLIENT}`, {
        role: "admin",
      }),
    ],
  ] as const) {
    const text = await res.text();
    check(
      (res.status === 401 || res.status === 403) &&
        text.includes(PRIVILEGE_ERROR),
      name,
      `HTTP ${res.status}`,
    );
  }
  // a staff token may write the column the source granted, with the value it already has (nothing changes)
  const same = await call(admin, "PATCH", `/rest/v1/profiles?id=eq.${ADMIN}`, {
    last_name: "Rehearsal",
  });
  check(
    same.status === 204,
    "a staff token may PATCH profiles.last_name (column grant plus policy, positive control)",
    `HTTP ${same.status}`,
  );
  await runStorageWrites(base, keys, { admin, staff, client }, check);
  return failures;
}

/**
 * Who may write bucket `events` through the Storage API, with real tokens
 * (storage-policies.sql: public.profiles role admin or staff; the read is public).
 * Every refusal has a POSITIVE CONTROL beside it (the same call, allowed, for an
 * account that may), and a refusal must be the row level security itself ("row-level
 * security" in Storage's answer), never an invalid key or a missing bucket. A refused
 * overwrite or delete is shown by what is left: the object is still there with its
 * bytes, read back with the service key. Everything it writes it removes.
 */
async function runStorageWrites(
  base: string,
  keys: { anon: string; service: string },
  tokens: { admin: string; staff: string; client: string },
  check: (ok: boolean, name: string, detail: string) => void,
): Promise<void> {
  const run = Math.random().toString(36).slice(2, 10);
  const key = (who: string) => `__rls_probe__/smoke-${who}-${run}.txt`;
  const url = (path: string) =>
    `${base}/storage/v1/object/events/${path.split("/").map(encodeURIComponent).join("/")}`;
  const headers = (bearer: string, extra: Record<string, string> = {}) => ({
    apikey: keys.anon,
    Authorization: `Bearer ${bearer}`,
    ...extra,
  });
  const put = (bearer: string, path: string, body: string, upsert = false) =>
    fetch(url(path), {
      method: "POST",
      headers: headers(bearer, {
        "Content-Type": "text/plain",
        ...(upsert ? { "x-upsert": "true" } : {}),
      }),
      body,
    });
  const del = (bearer: string, path: string) =>
    fetch(url(path), { method: "DELETE", headers: headers(bearer) });
  const stored = async (path: string) => {
    const res = await fetch(
      `${base}/storage/v1/object/authenticated/events/${path.split("/").map(encodeURIComponent).join("/")}`,
      {
        headers: {
          apikey: keys.service,
          Authorization: `Bearer ${keys.service}`,
        },
      },
    );
    return res.ok ? await res.text() : null;
  };
  const rlsRefusal = async (res: Response) => {
    const text = await res.text();
    return !res.ok && /row-level security/i.test(text);
  };
  const made: string[] = [];
  try {
    const adminKey = key("admin");
    const staffKey = key("staff");
    const a = await put(tokens.admin, adminKey, "by-admin");
    made.push(adminKey);
    check(
      a.status === 200,
      "an administrator's token uploads to events (positive control)",
      `HTTP ${a.status}`,
    );
    await a.text();
    const s = await put(tokens.staff, staffKey, "by-staff");
    made.push(staffKey);
    check(
      s.status === 200,
      "a staff token uploads to events (positive control)",
      `HTTP ${s.status}`,
    );
    await s.text();

    const c = await put(tokens.client, key("client"), "by-client");
    const clientRefused = await rlsRefusal(c);
    if (c.ok) made.push(key("client"));
    check(
      clientRefused,
      "a client token cannot upload to events (row-level security)",
      `HTTP ${c.status}`,
    );
    check(
      (await stored(key("client"))) === null,
      "and nothing was stored under the client's key",
      "",
    );
    const anon = await put(keys.anon, key("anon"), "by-anon");
    if (anon.ok) made.push(key("anon"));
    check(
      await rlsRefusal(anon),
      "the public key cannot upload to events (row-level security)",
      `HTTP ${anon.status}`,
    );

    // overwrite (the UPDATE half of an upsert): a client is refused and the bytes stay, staff may
    const over = await put(
      tokens.client,
      adminKey,
      "overwritten-by-client",
      true,
    );
    check(
      await rlsRefusal(over),
      "a client token cannot overwrite an administrator's object (row-level security)",
      `HTTP ${over.status}`,
    );
    check(
      (await stored(adminKey)) === "by-admin",
      "and the administrator's object is untouched",
      "",
    );
    const staffOver = await put(
      tokens.staff,
      adminKey,
      "by-admin-then-staff",
      true,
    );
    check(
      staffOver.status === 200 &&
        (await stored(adminKey)) === "by-admin-then-staff",
      "a staff token may overwrite it (positive control)",
      `HTTP ${staffOver.status}`,
    );
    await staffOver.text();

    // delete: a client's call changes nothing (Storage may answer an error or an empty success)
    const clientDel = await del(tokens.client, staffKey);
    await clientDel.text();
    check(
      (await stored(staffKey)) === "by-staff",
      "a client token cannot delete a staff member's object (it is still there with its bytes)",
      `HTTP ${clientDel.status}`,
    );
    const anonDel = await del(keys.anon, staffKey);
    await anonDel.text();
    check(
      (await stored(staffKey)) === "by-staff",
      "the public key cannot delete it either",
      `HTTP ${anonDel.status}`,
    );

    // the public read stays open: no key at all
    const read = await fetch(
      `${base}/storage/v1/object/public/events/${staffKey.split("/").map(encodeURIComponent).join("/")}`,
    );
    check(
      read.status === 200 && (await read.text()) === "by-staff",
      "an object of events is public to read, with no key at all (positive control)",
      `HTTP ${read.status}`,
    );

    // and the ones who may write may delete
    const staffDel = await del(tokens.staff, adminKey);
    await staffDel.text();
    check(
      staffDel.ok && (await stored(adminKey)) === null,
      "a staff token deletes an object of events (positive control)",
      `HTTP ${staffDel.status}`,
    );
    const adminDel = await del(tokens.admin, staffKey);
    await adminDel.text();
    check(
      adminDel.ok && (await stored(staffKey)) === null,
      "an administrator's token deletes an object of events (positive control)",
      `HTTP ${adminDel.status}`,
    );
  } finally {
    // anything a failed check left behind goes with the service key
    for (const path of made) {
      await (await del(keys.service, path)).text().catch(() => "");
    }
  }
}

/* ------------------------------------------------------------------ users */

interface Expected {
  id: string;
  email: string | null;
  hash: string | null;
  anonymous: boolean;
  /** profile.name of the source row: it must arrive in user_metadata.name. */
  name: string | null;
}

function readExpected(usersFile: string): Expected[] {
  const raw = JSON.parse(readFileSync(usersFile, "utf8")) as {
    rows: Record<string, unknown>[];
  };
  return raw.rows.map((r) => {
    const u = ((r.u ?? r) as Record<string, unknown>) ?? {};
    return {
      id: String(u.id),
      email: typeof u.email === "string" ? u.email.toLowerCase() : null,
      hash:
        typeof u.password === "string" && u.password !== "" ? u.password : null,
      anonymous: u.is_anonymous === true,
      name:
        typeof (u.profile as { name?: unknown } | null)?.name === "string"
          ? String((u.profile as { name: string }).name)
          : null,
    };
  });
}

async function runUsers(
  url: string,
  base: string,
  keys: { anon: string; service: string },
  usersFile: string,
  passwordsFile: string,
): Promise<string[]> {
  const failures: string[] = [];
  const check = (ok: boolean, name: string, detail = "") => {
    console.log(
      `${ok ? "PASS" : "FAIL"}  users ${name}${ok || !detail ? "" : ` (${detail})`}`,
    );
    if (!ok) failures.push(name);
  };
  const expected = readExpected(usersFile);
  const passwords = new Map(
    readFileSync(passwordsFile, "utf8")
      .trim()
      .split("\n")
      .map((l) => l.split("\t"))
      .filter((p) => p[2] !== "(no password)")
      .map((p) => [p[0], { email: p[1], password: p[2] }] as const),
  );
  const db = await connectBun(url);
  try {
    const hashes = async () =>
      new Map(
        (
          await db.query("SELECT id::text, encrypted_password FROM auth.users")
        ).map((r) => [String(r.id), String(r.encrypted_password ?? "")]),
      );
    const before = await hashes(); // before any sign-in
    for (const u of expected) {
      const row = (
        await db.query(
          `SELECT u.email, u.email_confirmed_at IS NOT NULL AS confirmed, u.is_anonymous,
                  u.raw_user_meta_data->>'name' AS name, u.raw_user_meta_data->>'locale' AS locale,
                  (SELECT count(*)::int FROM auth.identities i WHERE i.user_id = u.id AND i.provider = 'email') AS identities
           FROM auth.users u WHERE u.id = $1`,
          [u.id],
        )
      )[0];
      if (!row) {
        check(false, `${u.id.slice(0, 8)} exists with her id`);
        continue;
      }
      if (u.anonymous) {
        check(
          Boolean(row.is_anonymous) && row.email === null,
          `${u.id.slice(0, 8)} the anonymous user is there, anonymous, no address`,
        );
        continue;
      }
      check(
        String(row.email) === u.email,
        `${u.id.slice(0, 8)} id and (lower-cased) address kept`,
      );
      check(
        before.get(u.id) === u.hash,
        `${u.id.slice(0, 8)} bcrypt hash kept byte for byte (${u.hash?.slice(0, 4)}, cost ${u.hash?.slice(4, 6)})`,
      );
      check(Boolean(row.confirmed), `${u.id.slice(0, 8)} address confirmed`);
      check(
        (row.name ?? null) === u.name && row.locale === "es",
        `${u.id.slice(0, 8)} the source's profile.name and metadata both reached user_metadata`,
      );
      check(
        Number(row.identities) === 1,
        `${u.id.slice(0, 8)} one email identity`,
      );
    }
    for (const [id, p] of passwords) {
      const sign = (password: string) =>
        fetch(`${base}/auth/v1/token?grant_type=password`, {
          method: "POST",
          headers: gotrueHeaders(keys),
          body: JSON.stringify({ email: p.email.toLowerCase(), password }),
        });
      const ok = await sign(p.password);
      const body = (await ok.json()) as { user?: { id?: string } };
      check(
        ok.status === 200 && body.user?.id === id,
        `${id.slice(0, 8)} signs in with the original password (${ok.status})`,
      );
      // bcrypt reads 72 bytes only: a longer password cannot tell a wrong one apart
      if (Buffer.byteLength(p.password) < 72) {
        const bad = await sign(`${p.password}x`);
        check(
          bad.status === 400,
          `${id.slice(0, 8)} a wrong password is refused (${bad.status})`,
        );
      }
    }
    const after = await hashes();
    check(
      [...before].every(([id, h]) => after.get(id) === h),
      "no hash changed by signing in (GoTrue did not rehash)",
    );
  } finally {
    await db.close();
  }
  return failures;
}

/* ---------------------------------------------- the importer's refusals */

/**
 * Runs `import-users.ts --apply` on files made hostile on purpose and checks that
 * it refuses, names the field, writes nothing and prints no secret. A real
 * GoTrue answers a taken id and a bad hash with a bare 500 and no code; these
 * are the cases the pre-checks exist for.
 */
async function runRefusals(
  base: string,
  key: string,
  usersFile: string,
  refsFile: string,
): Promise<string[]> {
  const failures: string[] = [];
  const check = (ok: boolean, name: string, detail = "") => {
    console.log(
      `${ok ? "PASS" : "FAIL"}  refusals ${name}${ok || !detail ? "" : ` (${detail})`}`,
    );
    if (!ok) failures.push(name);
  };
  const raw = JSON.parse(readFileSync(usersFile, "utf8")) as {
    rows: Record<string, unknown>[];
  };
  const fields = (row: Record<string, unknown>) =>
    ((row.u ?? row) as Record<string, unknown>) ?? {};
  const index = raw.rows.findIndex((r) => {
    const u = fields(r);
    return (
      u.is_anonymous !== true &&
      typeof u.email === "string" &&
      typeof u.password === "string" &&
      u.password !== ""
    );
  });
  if (index < 0) throw new Error("the users file has no user with a password");
  const original = fields(raw.rows[index]!);
  const id = String(original.id);
  const email = String(original.email);
  const hash = String(original.password);
  const count = async (): Promise<number> => {
    const res = await fetch(
      `${base}/auth/v1/admin/users?page=1&per_page=1000`,
      {
        headers: { apikey: key, Authorization: `Bearer ${key}` },
      },
    );
    return ((await res.json()) as { users: unknown[] }).users.length;
  };
  const dir = mkdtempSync(join(tmpdir(), "essentia-refusals-"));
  try {
    const cases: {
      name: string;
      /** The id the report names the user by (a changed id is the user's new one). */
      reportedId: string;
      field: string;
      change: (u: Record<string, unknown>) => void;
      mentions: string;
    }[] = [
      {
        name: "an id that is taken, with another address",
        reportedId: id,
        field: "id",
        change: (u) => {
          u.email = "refusal-a@example.test";
        },
        mentions: "is already taken in the target",
      },
      {
        name: "an address that is taken, under another id",
        reportedId: "99999999-9999-4999-8999-999999999999",
        field: "email",
        change: (u) => {
          u.id = "99999999-9999-4999-8999-999999999999";
        },
        mentions: "already belongs in the target",
      },
      {
        name: "a hash that is not 60 characters of bcrypt",
        reportedId: id,
        field: "password_hash",
        change: (u) => {
          u.password = hash.slice(0, hash.length - 1);
        },
        mentions: "not a bcrypt hash",
      },
    ];
    for (const c of cases) {
      const rows = raw.rows.map((r, i) => {
        if (i !== index) return r;
        const copy = structuredClone(r);
        c.change(fields(copy));
        return copy;
      });
      const file = join(dir, "users.json");
      writeFileSync(file, JSON.stringify({ rows }), { mode: 0o600 });
      const before = await count();
      const child = Bun.spawn({
        cmd: [
          process.execPath,
          join(import.meta.dir, "import-users.ts"),
          "--users",
          file,
          "--refs",
          refsFile,
          "--apply",
        ],
        env: {
          PATH: process.env.PATH ?? "",
          HOME: process.env.HOME ?? "",
          TARGET_SUPABASE_URL: base,
          SUPABASE_SERVICE_ROLE_KEY: key,
        },
        stdout: "pipe",
        stderr: "pipe",
      });
      const [out, err] = await Promise.all([
        new Response(child.stdout).text(),
        new Response(child.stderr).text(),
      ]);
      const code = await child.exited;
      const text = `${out}\n${err}`;
      const after = await count();
      check(code === 1, `${c.name}: the importer exits 1 (${code})`);
      check(
        text.includes(`${c.reportedId}: ${c.field}:`) &&
          text.includes(c.mentions),
        `${c.name}: it names the user and the field \`${c.field}\``,
      );
      check(
        after === before,
        `${c.name}: nothing was written (${before} -> ${after} accounts)`,
      );
      const leaked = [
        email,
        email.toLowerCase(),
        "refusal-a@example.test",
        hash,
        hash.slice(0, hash.length - 1),
      ].filter((secret) => secret !== "" && text.includes(secret));
      check(
        leaked.length === 0 && !/\$2[aby]\$\d{2}\$/.test(text),
        `${c.name}: neither the hash nor an address in full was printed`,
      );
    }
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
  return failures;
}

/* ------------------------------------------------------------------- reset */

const LOCAL_HOSTS =
  /^(localhost|127\.0\.0\.1|\[?::1\]?|host\.docker\.internal|.*\.localhost)$/;
export const isLocalUrl = (raw: string): boolean => {
  try {
    return (
      LOCAL_HOSTS.test(new URL(raw).hostname) &&
      !raw.toLowerCase().includes("insforge")
    );
  } catch {
    return false;
  }
};

/**
 * Pure: does the output of `docker ps --format '{{.Ports}}'` publish this port
 * on the host (`0.0.0.0:55321->8000/tcp`, `127.0.0.1:55432->5432/tcp`)?
 */
export function portIsPublished(ps: string, port: number): boolean {
  return new RegExp(`:${port}->\\d+/`).test(ps);
}

const portOf = (raw: string): number => {
  const u = new URL(raw);
  return Number(
    u.port ||
      (u.protocol === "https:"
        ? 443
        : u.protocol.startsWith("postgres")
          ? 5432
          : 80),
  );
};

/**
 * "localhost" proves nothing: through an SSH tunnel the live database is also
 * 127.0.0.1 (restore.ts's header says so), and these commands delete users and
 * buckets. The positive proof is that a docker container of THIS machine
 * publishes the port of every URL. Throws with the reason.
 */
export async function assertLocalStack(urls: string[]): Promise<void> {
  for (const u of urls) {
    if (!isLocalUrl(u))
      throw new Error("the checks only talk to a stack on this machine");
  }
  let ps = "";
  try {
    const proc = Bun.spawn(["docker", "ps", "--format", "{{.Ports}}"], {
      stdout: "pipe",
      stderr: "pipe",
    });
    ps = await new Response(proc.stdout).text();
    if ((await proc.exited) !== 0) throw new Error("docker ps failed");
  } catch {
    throw new Error(
      "docker is required to prove the target is a local container",
    );
  }
  for (const u of urls) {
    if (!portIsPublished(ps, portOf(u))) {
      throw new Error(
        `no running docker container publishes port ${portOf(u)}: ${new URL(u).hostname}:${portOf(u)} may be an SSH tunnel to a real server, and these checks delete users and buckets`,
      );
    }
  }
}

async function runReset(base: string, key: string): Promise<string[]> {
  const h = { apikey: key, Authorization: `Bearer ${key}` };
  let users = 0;
  for (let page = 0; page < 20; page++) {
    const res = await fetch(`${base}/auth/v1/admin/users?page=1&per_page=200`, {
      headers: h,
    });
    const ids =
      ((await res.json()) as { users?: { id: string }[] }).users?.map(
        (u) => u.id,
      ) ?? [];
    if (ids.length === 0) break;
    for (const id of ids) {
      await fetch(`${base}/auth/v1/admin/users/${id}`, {
        method: "DELETE",
        headers: h,
      });
      users++;
    }
  }
  const buckets = (await (
    await fetch(`${base}/storage/v1/bucket`, { headers: h })
  ).json()) as { id: string }[];
  for (const b of Array.isArray(buckets) ? buckets : []) {
    await fetch(`${base}/storage/v1/bucket/${b.id}/empty`, {
      method: "POST",
      headers: h,
    });
    await fetch(`${base}/storage/v1/bucket/${b.id}`, {
      method: "DELETE",
      headers: h,
    });
  }
  console.log(
    `reset: ${users} user(s) and ${Array.isArray(buckets) ? buckets.length : 0} bucket(s) deleted`,
  );
  return [];
}

/* ------------------------------------------------------------------ inject */

interface Injection {
  name: string;
  /** SQL run as the target's superuser; a function receives the connection and returns the SQL to run. */
  inject: string;
  revert: string | ((db: Db) => Promise<string>);
  /** What the parity report must say (every difference is named by object). */
  expect: RegExp;
  /** Extra parity arguments (none by default). */
  args?: string[];
}

const RESERVE_SIG =
  "public.reserve_coupon(uuid, uuid, text, integer, integer, integer)";

export const INJECTIONS: Injection[] = [
  {
    name: "INSERT on a closed table granted to anon",
    inject: "GRANT INSERT ON public.coupons TO anon",
    revert: "REVOKE INSERT ON public.coupons FROM anon",
    expect: /coupons/,
  },
  {
    name: "a policy dropped",
    inject: "DROP POLICY admin_select_all_bookings ON public.bookings",
    revert:
      "CREATE POLICY admin_select_all_bookings ON public.bookings FOR SELECT TO authenticated USING (get_user_role(auth.uid()) = ANY (ARRAY['admin'::text, 'staff'::text]))",
    expect: /admin_select_all_bookings/,
  },
  {
    name: "a function body changed",
    inject:
      "CREATE OR REPLACE FUNCTION public.release_coupon_use(p_booking_id uuid) RETURNS void LANGUAGE plpgsql AS $f$ BEGIN NULL; END $f$",
    revert: async () => ORIGINAL.release,
    expect: /release_coupon_use/,
  },
  {
    name: "the exclusion constraint dropped",
    inject: "ALTER TABLE public.bookings DROP CONSTRAINT bookings_no_overlap",
    revert: async () => ORIGINAL.exclusion,
    expect: /bookings_no_overlap/,
  },
  {
    name: "a default ACL reopened (SELECT on new tables for anon)",
    inject:
      "ALTER DEFAULT PRIVILEGES FOR ROLE postgres IN SCHEMA public GRANT SELECT ON TABLES TO anon",
    revert:
      "ALTER DEFAULT PRIVILEGES FOR ROLE postgres IN SCHEMA public REVOKE SELECT ON TABLES FROM anon",
    expect: /default/i,
  },
  {
    name: "the global default EXECUTE for PUBLIC back on",
    inject:
      "ALTER DEFAULT PRIVILEGES FOR ROLE postgres GRANT EXECUTE ON FUNCTIONS TO PUBLIC",
    revert:
      "ALTER DEFAULT PRIVILEGES FOR ROLE postgres REVOKE EXECUTE ON FUNCTIONS FROM PUBLIC",
    expect: /default|PUBLIC/i,
  },
  {
    name: "a column-level privilege (UPDATE profiles.role for authenticated)",
    inject: "GRANT UPDATE (role) ON public.profiles TO authenticated",
    revert: "REVOKE UPDATE (role) ON public.profiles FROM authenticated",
    expect: /profiles/,
  },
  {
    name: "EXECUTE on a closed function granted to anon",
    inject: `GRANT EXECUTE ON FUNCTION ${RESERVE_SIG} TO anon`,
    revert: `REVOKE EXECUTE ON FUNCTION ${RESERVE_SIG} FROM anon`,
    expect: /reserve_coupon/,
  },
  {
    name: "row level security switched off on coupons",
    inject: "ALTER TABLE public.coupons DISABLE ROW LEVEL SECURITY",
    revert: "ALTER TABLE public.coupons ENABLE ROW LEVEL SECURITY",
    expect: /coupons/,
  },
  {
    name: "a trigger disabled",
    inject: "ALTER TABLE public.profiles DISABLE TRIGGER profiles_guard_role",
    revert: "ALTER TABLE public.profiles ENABLE TRIGGER profiles_guard_role",
    expect: /profiles_guard_role/,
  },
  {
    name: "service_role loses a privilege the owner had",
    inject: "REVOKE INSERT ON public.coupons FROM service_role",
    revert: "GRANT INSERT ON public.coupons TO service_role",
    expect: /coupons/,
  },
  {
    name: "an extra index",
    inject: "CREATE INDEX zz_extra_idx ON public.contacts (phone)",
    revert: "DROP INDEX public.zz_extra_idx",
    expect: /zz_extra_idx/,
  },
  {
    name: "a row changed (needs --content)",
    inject: `UPDATE public.app_settings SET value = '{"onlineDiscountPercent":6}' WHERE key = 'payments'`,
    revert: `UPDATE public.app_settings SET value = '{"onlineDiscountPercent":5}' WHERE key = 'payments'`,
    expect: /app_settings/,
  },
  {
    name: "a row added (row count)",
    inject:
      "INSERT INTO public.whatsapp_suppressed_phones (phone) VALUES ('+34999999999')",
    revert:
      "DELETE FROM public.whatsapp_suppressed_phones WHERE phone = '+34999999999'",
    expect: /whatsapp_suppressed_phones/,
  },
  {
    name: "a sequence moved",
    inject: "SELECT setval('public.memberships_id_seq', 99)",
    revert: "SELECT setval('public.memberships_id_seq', 2)",
    expect: /memberships_id_seq/,
  },
  {
    name: "anyone may CREATE in schema public",
    inject: "GRANT CREATE ON SCHEMA public TO anon",
    revert: "REVOKE CREATE ON SCHEMA public FROM anon",
    expect: /CREATE|schema/i,
  },
  {
    name: "anon given BYPASSRLS",
    inject: "ALTER ROLE anon BYPASSRLS",
    revert: "ALTER ROLE anon NOBYPASSRLS",
    expect: /anon has BYPASSRLS/,
  },
  {
    name: "authenticated made a member of service_role",
    inject: "GRANT service_role TO authenticated",
    revert: "REVOKE service_role FROM authenticated",
    expect: /authenticated is a member of service_role/,
  },
  {
    name: "a stray policy on storage.objects (could open the private bucket)",
    inject:
      "CREATE POLICY zz_stray ON storage.objects FOR SELECT TO anon USING (true)",
    revert: "DROP POLICY zz_stray ON storage.objects",
    expect: /zz_stray/,
  },
  {
    name: "one of the four storage policies missing",
    inject: "DROP POLICY public_read_events ON storage.objects",
    revert:
      "CREATE POLICY public_read_events ON storage.objects FOR SELECT TO public USING (bucket_id = 'events')",
    expect: /public_read_events/,
  },
  {
    name: "a storage write policy missing",
    inject: "DROP POLICY admin_staff_update_events ON storage.objects",
    revert:
      "CREATE POLICY admin_staff_update_events ON storage.objects FOR UPDATE TO authenticated USING (bucket_id = 'events' AND public.get_user_role(auth.uid()) IN ('admin', 'staff')) WITH CHECK (bucket_id = 'events' AND public.get_user_role(auth.uid()) IN ('admin', 'staff'))",
    expect: /admin_staff_update_events/,
  },
  {
    name: "the former open storage write (any signed-in account may upload to events)",
    inject:
      "CREATE POLICY authenticated_upload_events ON storage.objects FOR INSERT TO authenticated WITH CHECK (bucket_id = 'events')",
    revert: "DROP POLICY authenticated_upload_events ON storage.objects",
    expect: /authenticated_upload_events/,
  },
  {
    name: "a storage write with no role test (the bucket alone)",
    inject:
      "ALTER POLICY admin_staff_delete_events ON storage.objects USING (bucket_id = 'events')",
    revert:
      "ALTER POLICY admin_staff_delete_events ON storage.objects USING (bucket_id = 'events' AND public.get_user_role(auth.uid()) IN ('admin', 'staff'))",
    expect: /admin_staff_delete_events/,
  },
  {
    name: "a storage write that lets a partner in too",
    inject:
      "ALTER POLICY admin_staff_upload_events ON storage.objects WITH CHECK (bucket_id = 'events' AND public.get_user_role(auth.uid()) IN ('admin', 'staff', 'partner'))",
    revert:
      "ALTER POLICY admin_staff_upload_events ON storage.objects WITH CHECK (bucket_id = 'events' AND public.get_user_role(auth.uid()) IN ('admin', 'staff'))",
    expect: /admin_staff_upload_events/,
  },
  // the table's updated_at trigger is off around both writes, so the revert is exact
  {
    name: "the old file host still stored (needs --old-host)",
    inject:
      "ALTER TABLE public.blog_posts DISABLE TRIGGER USER; UPDATE public.blog_posts SET cover_image_url = 'https://abc123.eu-central.insforge.app/api/storage/buckets/blog/objects/x.webp' WHERE slug = 'post-1'; ALTER TABLE public.blog_posts ENABLE TRIGGER USER",
    revert:
      "ALTER TABLE public.blog_posts DISABLE TRIGGER USER; UPDATE public.blog_posts SET cover_image_url = seo_og_image_url WHERE slug = 'post-1'; ALTER TABLE public.blog_posts ENABLE TRIGGER USER",
    expect: /still contain the old host/,
    args: ["--old-host", "abc123.eu-central.insforge.app"],
  },
];

/** What a few reverts need to put back exactly (read before the first injection). */
const ORIGINAL = { release: "", exclusion: "" };

async function parity(extra: string[]): Promise<{ code: number; out: string }> {
  const proc = Bun.spawn(
    ["bun", join(import.meta.dir, "parity.ts"), "--content", ...extra],
    {
      env: process.env,
      stdout: "pipe",
      stderr: "pipe",
      cwd: join(import.meta.dir, "..", ".."),
    },
  );
  const out =
    (await new Response(proc.stdout).text()) +
    (await new Response(proc.stderr).text());
  return { code: await proc.exited, out };
}

async function runInject(url: string): Promise<string[]> {
  const failures: string[] = [];
  const db = await connectBun(url);
  try {
    const baseline = await parity([]);
    console.log(
      `${baseline.code === 0 ? "PASS" : "FAIL"}  inject baseline: parity is green before anything is injected (exit ${baseline.code})`,
    );
    if (baseline.code !== 0) {
      console.log(baseline.out.slice(0, 600));
      return ["baseline is not green"];
    }
    ORIGINAL.release = String(
      (
        await db.query(
          "SELECT pg_get_functiondef('public.release_coupon_use(uuid)'::regprocedure) AS d",
        )
      )[0].d,
    );
    ORIGINAL.exclusion = `ALTER TABLE public.bookings ADD CONSTRAINT bookings_no_overlap ${String((await db.query("SELECT pg_get_constraintdef(oid) AS d FROM pg_constraint WHERE conname = 'bookings_no_overlap'"))[0].d)}`;
    for (const inj of INJECTIONS) {
      const revertSql =
        typeof inj.revert === "string" ? inj.revert : await inj.revert(db);
      await db.query(inj.inject);
      const seen = await parity(inj.args ?? []);
      const named = inj.expect.test(seen.out);
      const detected = seen.code === 1 && named;
      const first =
        seen.out
          .split("\n")
          .find((l) => /\[(error|critical)\]/.test(l))
          ?.trim()
          .slice(0, 110) ?? "(no difference line)";
      await db.query(revertSql);
      const back = await parity(inj.args ?? []);
      const ok = detected && back.code === 0;
      console.log(
        `${ok ? "PASS" : "FAIL"}  inject ${inj.name}: parity exit ${seen.code}${named ? "" : " (NOT NAMED)"} -> ${first}; after the revert exit ${back.code}`,
      );
      if (!ok) {
        failures.push(inj.name);
        if (back.code !== 0) {
          console.log(
            `      the target is no longer at parity: ${back.out.split("\n").slice(0, 4).join(" | ")}`,
          );
          break;
        }
      }
    }
  } finally {
    await db.close();
  }
  return failures;
}

/* -------------------------------------------------------------------- main */

function option(name: string): string {
  const i = process.argv.indexOf(name);
  const v = i === -1 ? "" : (process.argv[i + 1] ?? "");
  if (!v) {
    console.error(`missing ${name}`);
    process.exit(2);
  }
  return v;
}

async function main() {
  const command = process.argv[2] ?? "";
  const url = process.env.TARGET_DATABASE_URL ?? "";
  const base = (process.env.TARGET_SUPABASE_URL ?? "").replace(/\/+$/, "");
  const service = process.env.SUPABASE_SERVICE_ROLE_KEY ?? "";
  const anon = process.env.TARGET_SUPABASE_ANON_KEY ?? "";
  if (!["users", "smoke", "inject", "reset", "refusals"].includes(command)) {
    console.error(
      "usage: rehearsal-checks.ts users|smoke|inject|reset|refusals (see the header)",
    );
    process.exit(2);
  }
  if (!url || !base || !service || !anon) {
    console.error(
      "set TARGET_DATABASE_URL, TARGET_SUPABASE_URL, SUPABASE_SERVICE_ROLE_KEY and TARGET_SUPABASE_ANON_KEY",
    );
    process.exit(2);
  }
  if ([url, base].some((v) => v.toLowerCase().includes("insforge"))) {
    console.error("refusing to run: the target looks like Insforge");
    process.exit(2);
  }
  try {
    await assertLocalStack([base, url]);
  } catch (error) {
    console.error(`refusing to run: ${(error as Error).message}`);
    process.exit(2);
  }
  const gateway = process.argv.includes("--auth-gateway")
    ? option("--auth-gateway")
    : "";
  if (gateway !== "" && gateway !== "closed") {
    console.error('--auth-gateway takes "closed" (or is left out)');
    process.exit(2);
  }
  const failures =
    command === "users"
      ? await runUsers(
          url,
          base,
          { anon, service },
          option("--users"),
          option("--passwords"),
        )
      : command === "smoke"
        ? [
            ...(await runSql(url)),
            ...(await runHttp(base, { anon, service })),
            ...(process.argv.includes("--passwords")
              ? await runTokens(base, { anon, service }, option("--passwords"))
              : []),
            ...(gateway === "closed"
              ? await runAuthGateway(base, { anon, service })
              : []),
          ]
        : command === "reset"
          ? await runReset(base, service)
          : command === "refusals"
            ? await runRefusals(
                base,
                service,
                option("--users"),
                option("--refs"),
              )
            : await runInject(url);
  console.log(
    failures.length === 0
      ? `\n${command.toUpperCase()} OK`
      : `\n${command.toUpperCase()} FAILED: ${failures.length}`,
  );
  process.exit(failures.length === 0 ? 0 : 1);
}

if (import.meta.main) {
  main().catch((error) => {
    console.error(
      scrubSecrets(error instanceof Error ? error.message : String(error), [
        process.env.TARGET_DATABASE_URL ?? "",
        process.env.SOURCE_DATABASE_URL ?? "",
        process.env.SUPABASE_SERVICE_ROLE_KEY ?? "",
        process.env.TARGET_SUPABASE_ANON_KEY ?? "",
      ]),
    );
    process.exit(2);
  });
}
