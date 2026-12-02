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
 *   smoke [--passwords passwords.txt]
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
 *     real JWT (the SQL cases set the claim by hand and cannot prove that).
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
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { connectBun, scrubSecrets, type Db } from "./db";

const ADMIN = "00000001-aaaa-4aaa-8aaa-000000000001";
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

/* -------------------------------------------------- real tokens through HTTP */

async function runTokens(
  base: string,
  anonKey: string,
  passwordsFile: string,
): Promise<string[]> {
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
      headers: { apikey: anonKey, "Content-Type": "application/json" },
      body: JSON.stringify({
        email: a.email.toLowerCase(),
        password: a.password,
      }),
    });
    return String(
      ((await res.json()) as { access_token?: string }).access_token ?? "",
    );
  };
  const [admin, client] = [await token(ADMIN), await token(CLIENT)];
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
  return failures;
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
  anonKey: string,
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
          headers: { apikey: anonKey, "Content-Type": "application/json" },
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
  if (!["users", "smoke", "inject", "reset"].includes(command)) {
    console.error(
      "usage: rehearsal-checks.ts users|smoke|inject|reset (see the header)",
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
  const failures =
    command === "users"
      ? await runUsers(
          url,
          base,
          anon,
          option("--users"),
          option("--passwords"),
        )
      : command === "smoke"
        ? [
            ...(await runSql(url)),
            ...(await runHttp(base, { anon, service })),
            ...(process.argv.includes("--passwords")
              ? await runTokens(base, anon, option("--passwords"))
              : []),
          ]
        : command === "reset"
          ? await runReset(base, service)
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
