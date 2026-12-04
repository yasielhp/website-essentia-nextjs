import { createHmac } from "node:crypto";
import { SQL } from "bun";

/**
 * Support for the `*.live.test.ts` files: tests that run the app's REAL code
 * against a REAL Supabase stack (GoTrue, PostgREST, Storage, Postgres), which
 * until they existed nothing in this repository ever met (the other tests
 * mock supabase-js, or use PGlite).
 *
 * TEST SUPPORT ONLY. Nothing in the app imports this module. It is inert when
 * it is imported (it opens no connection and reads nothing but
 * `SUPABASE_LIVE_LOCAL`): the live tests are skipped by default, so the
 * ordinary `bun test` stays fast and never needs a server.
 *
 * HOW TO RUN THEM (the stack is the one `supabase start` makes, on this
 * machine; its keys come from your shell, never from a file in the repository):
 *
 *   set -a; source <file with API_URL ANON_KEY SERVICE_ROLE_KEY DB_URL JWT_SECRET>; set +a
 *   SUPABASE_LIVE_LOCAL=1 NEXT_PUBLIC_SUPABASE_URL=$API_URL \
 *     NEXT_PUBLIC_SUPABASE_ANON_KEY=$ANON_KEY SUPABASE_SERVICE_ROLE_KEY=$SERVICE_ROLE_KEY \
 *     bun test app/lib/*.live.test.ts
 *
 * OPEN OR CLOSED GATEWAY. The stack the Supabase CLI makes lets the PUBLIC key
 * into GoTrue (`/auth/v1/*`): its gateway has no key rule at all. The plan
 * (phase 1) closes `/auth/v1/*` to everything but the service key, and the
 * app's server sends that key as the `apikey` of every call it makes to GoTrue
 * (`app/lib/auth-client.ts`). The tests that probe GoTrue with the public key
 * therefore have two strict answers, and `authGatewayMode()` says which one the
 * stack in front of them gives (it asks, it does not trust a setting). To run
 * them against a gateway that is closed, give `NEXT_PUBLIC_SUPABASE_URL` that
 * gateway's address (DB_URL stays the database's own) and set
 * `SUPABASE_LIVE_GATEWAY=closed`: the run then FAILS if the gateway turns out
 * to be open, so a rule that is not on can never pass as one that is. Unset
 * (or `open`), the run fails if the gateway turns out to be closed.
 *
 * WHAT STOPS THEM FROM TOUCHING ANYTHING ELSE. `liveStack()` refuses unless the
 * API URL and the database host are 127.0.0.1 or localhost, and the two keys
 * are JWTs of the roles their names say. `guardFetchToLocal()` replaces
 * `fetch` for the whole process with one that throws on any other host, so a
 * code path that reaches for Insforge, the VPS or any live service fails
 * instead of calling it. Bun loads `.env.local` by itself: the variables of
 * the old backend and the keys of the mailer are removed from `process.env`
 * (`scrubEnvironment`), and the tests mock the mailer anyway.
 *
 * Everything the tests create is prefixed `live_` (the tables the app names
 * itself, `profiles` and `service_settings`, are the exception: they are
 * created only when absent, marked with a comment, and dropped again).
 */

export const LIVE = Boolean(process.env.SUPABASE_LIVE_LOCAL);

const LOCAL_HOSTS: ReadonlySet<string> = new Set(["127.0.0.1", "localhost"]);

/** Whether an address points at this machine and nowhere else. */
export function isLocalUrl(raw: string | undefined | null): boolean {
  if (!raw) return false;
  try {
    const url = new URL(raw);
    return LOCAL_HOSTS.has(url.hostname);
  } catch {
    return false;
  }
}

/** The claims of a JWT, read without verifying anything. */
export function jwtClaims(token: string): Record<string, unknown> {
  const part = token.split(".")[1];
  if (!part) throw new Error("not a JWT");
  return JSON.parse(Buffer.from(part, "base64url").toString("utf8")) as Record<
    string,
    unknown
  >;
}

export type LiveStack = {
  apiUrl: string;
  anonKey: string;
  serviceKey: string;
  /** Connection string of the non-superuser `postgres` role. */
  dbUrl: string;
  /** The same connection as `supabase_admin` (owner of the Supabase objects). */
  adminDbUrl: string;
  jwtSecret: string;
};

/**
 * What the live tests need, checked. Throws (the test run fails loudly) when
 * anything is missing or does not point at this machine.
 */
export function liveStack(): LiveStack {
  const apiUrl = process.env.NEXT_PUBLIC_SUPABASE_URL;
  const anonKey = process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY;
  const serviceKey = process.env.SUPABASE_SERVICE_ROLE_KEY;
  const dbUrl = process.env.DB_URL;
  const jwtSecret = process.env.JWT_SECRET;
  if (!apiUrl || !anonKey || !serviceKey || !dbUrl || !jwtSecret) {
    throw new Error(
      "live tests: set NEXT_PUBLIC_SUPABASE_URL, NEXT_PUBLIC_SUPABASE_ANON_KEY, SUPABASE_SERVICE_ROLE_KEY, DB_URL and JWT_SECRET (see app/lib/live-local.ts)",
    );
  }
  if (!isLocalUrl(apiUrl)) {
    throw new Error(
      "live tests: NEXT_PUBLIC_SUPABASE_URL must be http://127.0.0.1 or http://localhost; refusing to run",
    );
  }
  const db = new URL(dbUrl);
  if (!LOCAL_HOSTS.has(db.hostname)) {
    throw new Error(
      "live tests: DB_URL must point at 127.0.0.1 or localhost; refusing to run",
    );
  }
  if (jwtClaims(anonKey).role !== "anon") {
    throw new Error(
      "live tests: NEXT_PUBLIC_SUPABASE_ANON_KEY is not an anon key",
    );
  }
  if (jwtClaims(serviceKey).role !== "service_role") {
    throw new Error(
      "live tests: SUPABASE_SERVICE_ROLE_KEY is not a service_role key",
    );
  }
  const admin = new URL(dbUrl);
  admin.username = "supabase_admin";
  return {
    apiUrl: apiUrl.replace(/\/+$/, ""),
    anonKey,
    serviceKey,
    dbUrl,
    adminDbUrl: admin.toString(),
    jwtSecret,
  };
}

export type GatewayMode = "open" | "closed";

/**
 * Whether the gateway in front of the stack lets the PUBLIC key into GoTrue,
 * found out by asking: `GET /auth/v1/settings` with the public key is answered
 * 200 by an open gateway and refused 401 or 403 by one that is closed. What
 * the run EXPECTS is `SUPABASE_LIVE_GATEWAY` (`open`, the default, or
 * `closed`); a stack that is the other way throws, so neither mode can pass by
 * accident. A closed gateway's refusal is a body of its own, `{ message }`
 * with no GoTrue `code`; any other answer is an error, not a mode.
 */
export async function authGatewayMode(stack: LiveStack): Promise<GatewayMode> {
  const expected = process.env.SUPABASE_LIVE_GATEWAY ?? "open";
  if (expected !== "open" && expected !== "closed") {
    throw new Error(
      `live tests: SUPABASE_LIVE_GATEWAY must be "open" or "closed", not "${expected}"`,
    );
  }
  const answer = await fetch(`${stack.apiUrl}/auth/v1/settings`, {
    headers: {
      apikey: stack.anonKey,
      Authorization: `Bearer ${stack.anonKey}`,
    },
  });
  const body = (await answer.json().catch(() => null)) as {
    message?: unknown;
    code?: unknown;
    error_code?: unknown;
  } | null;
  let mode: GatewayMode;
  if (answer.status === 200) {
    mode = "open";
  } else if (
    (answer.status === 401 || answer.status === 403) &&
    typeof body?.message === "string" &&
    body.code === undefined &&
    body.error_code === undefined
  ) {
    mode = "closed";
  } else {
    throw new Error(
      `live tests: GET /auth/v1/settings with the public key answered ${answer.status}: neither an open gateway (200) nor a closed one (401 or 403 from the gateway itself)`,
    );
  }
  if (mode !== expected) {
    throw new Error(
      `live tests: the gateway is ${mode} and this run expects it ${expected} (SUPABASE_LIVE_GATEWAY)`,
    );
  }
  return mode;
}

/**
 * Removes from this process the variables that could point the code at
 * anything but the local stack. Bun reads `.env.local` on its own, and on this
 * machine it holds the old backend's keys and the mailer's.
 */
export function scrubEnvironment(): void {
  for (const name of Object.keys(process.env)) {
    if (/INSFORGE/i.test(name)) delete process.env[name];
  }
  for (const name of ["RESEND_API_KEY", "RESEND_FROM_EMAIL"]) {
    delete process.env[name];
  }
}

/**
 * Replaces `fetch` with one that refuses every host but this machine's, and
 * returns what puts the real one back. Called by every live test before any
 * client is made.
 */
export function guardFetchToLocal(): () => void {
  const real = globalThis.fetch;
  const guarded = ((input: unknown, init?: RequestInit) => {
    const raw =
      typeof input === "string"
        ? input
        : input instanceof URL
          ? input.toString()
          : input instanceof Request
            ? input.url
            : String(input);
    if (!isLocalUrl(raw)) {
      throw new Error(`live tests: refusing a request to a non-local host`);
    }
    return real(input as RequestInfo, init);
  }) as typeof fetch;
  globalThis.fetch = guarded;
  return () => {
    globalThis.fetch = real;
  };
}

/** A direct connection to the stack's Postgres, as `supabase_admin`. */
export function adminSql(stack: LiveStack): SQL {
  return new SQL({ url: stack.adminDbUrl, max: 2 });
}

/** Signs a JWT (HS256) with the stack's secret: for tokens GoTrue would never hand out. */
export function mintJwt(
  stack: LiveStack,
  claims: Record<string, unknown>,
  options: { secret?: string } = {},
): string {
  const b64 = (value: unknown) =>
    Buffer.from(JSON.stringify(value)).toString("base64url");
  const head = b64({ alg: "HS256", typ: "JWT" });
  const body = b64(claims);
  const signature = createHmac("sha256", options.secret ?? stack.jwtSecret)
    .update(`${head}.${body}`)
    .digest("base64url");
  return `${head}.${body}.${signature}`;
}

/** Calls `fn` until it answers something other than `undefined`, or throws when time is up. */
export async function waitFor<T>(
  what: string,
  fn: () => Promise<T | undefined>,
  timeoutMs = 15_000,
  everyMs = 150,
): Promise<T> {
  const until = Date.now() + timeoutMs;
  for (;;) {
    const value = await fn();
    if (value !== undefined) return value;
    if (Date.now() > until) throw new Error(`timed out waiting for ${what}`);
    await new Promise((resolve) => setTimeout(resolve, everyMs));
  }
}

export const sleep = (ms: number) =>
  new Promise<void>((resolve) => setTimeout(resolve, ms));

// ---------------------------------------------------------------------------
// The scratch schema
// ---------------------------------------------------------------------------

const MARK = "live-test scratch";

/** Whether this process made the `btree_gist` extension (and so removes it). */
let madeBtreeGist = false;

/** The tables the app names itself and the live tests create only when absent. */
const APP_TABLES = ["profiles", "service_settings"] as const;

/**
 * The three WRITE policies `scripts/supabase-migration/storage-policies.sql` puts on
 * `storage.objects`. They call `public.get_user_role`, so Postgres will not drop that
 * function while they exist: `dropScratchSchema` takes them off first (a run that died
 * before its own cleanup would otherwise leave every later live file unable to rebuild
 * the scratch schema). The public read does not depend on it and is not touched here.
 */
export const STORAGE_WRITE_POLICIES = [
  "admin_staff_upload_events",
  "admin_staff_update_events",
  "admin_staff_delete_events",
] as const;

/**
 * Drops everything `createScratchSchema` makes. Never drops a table of the
 * same name that is not marked as ours.
 */
export async function dropScratchSchema(sql: SQL): Promise<void> {
  await sql.unsafe(`
    DROP TABLE IF EXISTS public.live_bookings, public.live_closed,
      public.live_open_by_default, public.live_coupons, public.live_docs CASCADE;
    DROP FUNCTION IF EXISTS public.live_reserve_coupon(text, integer);
    DROP FUNCTION IF EXISTS public.live_ping();
    DROP FUNCTION IF EXISTS public.live_uuid();
    DROP FUNCTION IF EXISTS public.live_bool(boolean);
    DROP FUNCTION IF EXISTS public.live_json();
    DROP FUNCTION IF EXISTS public.live_void();
    DROP FUNCTION IF EXISTS public.live_nulls(text, boolean);
    DROP FUNCTION IF EXISTS public.live_rows();
  `);
  for (const name of APP_TABLES) {
    const rows = await sql.unsafe(
      `SELECT obj_description(to_regclass('public.${name}'), 'pg_class') AS c`,
    );
    if ((rows[0] as { c: string | null }).c === MARK) {
      await sql.unsafe(`DROP TABLE public.${name} CASCADE`);
    }
  }
  for (const policy of STORAGE_WRITE_POLICIES) {
    await sql.unsafe(`DROP POLICY IF EXISTS ${policy} ON storage.objects`);
  }
  await sql.unsafe(`DROP FUNCTION IF EXISTS public.get_user_role(uuid)`);
  if (madeBtreeGist) {
    await sql.unsafe(`DROP EXTENSION IF EXISTS btree_gist`);
    madeBtreeGist = false;
  }
  await sql.unsafe(`NOTIFY pgrst, 'reload schema'`);
}

/**
 * The scratch schema: a handful of tables in `public` that mimic the real
 * ones, with the real repository's policies and grants. Refuses when a table
 * the app names (`profiles`, `service_settings`) already exists and is not
 * ours. Created as `supabase_admin`, the role the real restore connects as,
 * with every GRANT and REVOKE written out (the stack's default privileges give
 * `anon` and `authenticated` everything on a new table; the repository's rule
 * is to revoke in the same migration).
 */
export async function createScratchSchema(
  sql: SQL,
  stack: LiveStack,
): Promise<void> {
  for (const name of APP_TABLES) {
    const rows = await sql.unsafe(
      `SELECT to_regclass('public.${name}') IS NOT NULL AS present,
              obj_description(to_regclass('public.${name}'), 'pg_class') AS c`,
    );
    const row = rows[0] as { present: boolean; c: string | null };
    if (row.present && row.c !== MARK) {
      throw new Error(
        `live tests: public.${name} already exists and is not a scratch table; refusing to touch it`,
      );
    }
  }
  await dropScratchSchema(sql);
  const had = (await sql.unsafe(
    `SELECT 1 FROM pg_extension WHERE extname = 'btree_gist'`,
  )) as unknown[];
  if (had.length === 0) {
    await sql.unsafe(`CREATE EXTENSION btree_gist WITH SCHEMA extensions`);
    madeBtreeGist = true;
  }
  await sql.unsafe(`
    CREATE TABLE public.profiles (
      id uuid PRIMARY KEY,
      role text NOT NULL,
      email text,
      first_name text,
      last_name text,
      full_name text,
      preferred_language text,
      phone text,
      gender text,
      avatar_url text,
      job_title text,
      schedule jsonb,
      slot_interval_minutes integer,
      newsletter_subscribed boolean NOT NULL DEFAULT false,
      created_at timestamptz NOT NULL DEFAULT now(),
      CONSTRAINT profiles_role_check CHECK (role IN ('admin','staff','partner','client','contact'))
    );
    COMMENT ON TABLE public.profiles IS '${MARK}';
    ALTER TABLE public.profiles ENABLE ROW LEVEL SECURITY;
    REVOKE INSERT, UPDATE, DELETE ON public.profiles FROM anon, authenticated;
    GRANT UPDATE (full_name, preferred_language) ON public.profiles TO authenticated;

    -- As the repository's own migration narrows it: the caller's own role only.
    CREATE FUNCTION public.get_user_role(p_user uuid) RETURNS text
      LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public
      AS $$ SELECT role FROM public.profiles WHERE id = p_user AND id = auth.uid() $$;
    REVOKE EXECUTE ON FUNCTION public.get_user_role(uuid) FROM PUBLIC, anon;
    GRANT EXECUTE ON FUNCTION public.get_user_role(uuid) TO authenticated, service_role;

    CREATE POLICY profiles_select_own ON public.profiles FOR SELECT TO authenticated
      USING (id = auth.uid());
    CREATE POLICY profiles_select_staff ON public.profiles FOR SELECT TO authenticated
      USING (public.get_user_role(auth.uid()) IN ('admin','staff'));
    CREATE POLICY profiles_update_own ON public.profiles FOR UPDATE TO authenticated
      USING (id = auth.uid()) WITH CHECK (id = auth.uid());

    CREATE TABLE public.service_settings (
      id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
      title text NOT NULL,
      active boolean NOT NULL DEFAULT true
    );
    COMMENT ON TABLE public.service_settings IS '${MARK}';
    ALTER TABLE public.service_settings ENABLE ROW LEVEL SECURITY;
    REVOKE INSERT, UPDATE, DELETE ON public.service_settings FROM anon, authenticated;
    CREATE POLICY service_settings_read_active ON public.service_settings
      FOR SELECT TO anon, authenticated USING (active);
    CREATE POLICY service_settings_read_team ON public.service_settings
      FOR SELECT TO authenticated USING (public.get_user_role(auth.uid()) IN ('admin','staff','partner'));

    CREATE TABLE public.live_bookings (
      id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
      staff_id uuid NOT NULL,
      status text NOT NULL DEFAULT 'pending',
      slot tstzrange NOT NULL,
      starts_at timestamptz NOT NULL,
      price numeric(10,2) NOT NULL,
      cents bigint NOT NULL DEFAULT 0,
      tags text[] NOT NULL DEFAULT '{}',
      meta jsonb NOT NULL DEFAULT '{}'::jsonb,
      day date NOT NULL DEFAULT current_date,
      CONSTRAINT live_bookings_no_overlap EXCLUDE USING gist
        (staff_id WITH =, slot WITH &&) WHERE (status NOT IN ('draft','cancelled'))
    );
    ALTER TABLE public.live_bookings ENABLE ROW LEVEL SECURITY;
    REVOKE INSERT, UPDATE, DELETE ON public.live_bookings FROM anon, authenticated;
    CREATE POLICY live_bookings_staff_read ON public.live_bookings FOR SELECT TO authenticated
      USING (public.get_user_role(auth.uid()) IN ('admin','staff'));

    CREATE TABLE public.live_closed (
      id integer PRIMARY KEY,
      secret text NOT NULL
    );
    ALTER TABLE public.live_closed ENABLE ROW LEVEL SECURITY;
    REVOKE INSERT, UPDATE, DELETE ON public.live_closed FROM anon, authenticated;
    INSERT INTO public.live_closed VALUES (1, 'only the service key reads this');

    -- A table made the careless way: no RLS and no REVOKE, so the stack's
    -- default privileges decide who may write it.
    CREATE TABLE public.live_open_by_default (id integer PRIMARY KEY, note text);

    CREATE TABLE public.live_coupons (
      id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
      code text NOT NULL UNIQUE,
      uses integer NOT NULL DEFAULT 0,
      note text,
      updated_at timestamptz
    );
    ALTER TABLE public.live_coupons ENABLE ROW LEVEL SECURITY;
    REVOKE INSERT, UPDATE, DELETE ON public.live_coupons FROM anon, authenticated;

    CREATE TABLE public.live_docs (
      id integer PRIMARY KEY,
      owner uuid NOT NULL,
      body text
    );
    ALTER TABLE public.live_docs ENABLE ROW LEVEL SECURITY;
    GRANT SELECT, INSERT, UPDATE, DELETE ON public.live_docs TO authenticated;
    CREATE POLICY live_docs_own ON public.live_docs FOR ALL TO authenticated
      USING (owner = auth.uid()) WITH CHECK (owner = auth.uid());

    CREATE FUNCTION public.live_reserve_coupon(p_code text, p_delta integer) RETURNS text
      LANGUAGE plpgsql AS $fn$
      BEGIN
        UPDATE public.live_coupons SET uses = uses + p_delta WHERE code = p_code;
        IF NOT FOUND THEN RETURN 'not_found'; END IF;
        RETURN 'ok';
      END $fn$;
    REVOKE EXECUTE ON FUNCTION public.live_reserve_coupon(text, integer) FROM PUBLIC, anon, authenticated;
    GRANT EXECUTE ON FUNCTION public.live_reserve_coupon(text, integer) TO service_role;

    CREATE FUNCTION public.live_ping() RETURNS text LANGUAGE sql AS $$ SELECT 'pong'::text $$;
    GRANT EXECUTE ON FUNCTION public.live_ping() TO anon, authenticated, service_role;

    -- The return shapes the app's own functions have (uuid: upsert_contact,
    -- boolean: record_campaign_event, jsonb: update_booking_returning_previous,
    -- void: release_coupon_use) and a null among the arguments.
    CREATE FUNCTION public.live_uuid() RETURNS uuid LANGUAGE sql AS $$ SELECT '11111111-2222-4333-8444-555555555555'::uuid $$;
    CREATE FUNCTION public.live_bool(p boolean) RETURNS boolean LANGUAGE sql AS $$ SELECT NOT p $$;
    CREATE FUNCTION public.live_json() RETURNS jsonb LANGUAGE sql AS $$ SELECT '{"a": [1, 2], "b": null}'::jsonb $$;
    CREATE FUNCTION public.live_void() RETURNS void LANGUAGE sql AS $$ SELECT 1 $$;
    CREATE FUNCTION public.live_nulls(p_a text, p_b boolean) RETURNS text LANGUAGE sql
      AS $$ SELECT coalesce(p_a, 'null-a') || ':' || coalesce(p_b::text, 'null-b') $$;
    CREATE FUNCTION public.live_rows() RETURNS TABLE (n integer, label text) LANGUAGE sql
      AS $$ SELECT * FROM (VALUES (1, 'one'), (2, 'two')) AS t(n, label) $$;
    GRANT EXECUTE ON FUNCTION public.live_uuid(), public.live_bool(boolean), public.live_json(),
      public.live_void(), public.live_nulls(text, boolean), public.live_rows() TO service_role;

    GRANT ALL ON ALL TABLES IN SCHEMA public TO service_role;
  `);
  // The previous file of a run dropped tables of the SAME names a moment ago,
  // and PostgREST reloads its schema cache one NOTIFY at a time: a cache that
  // still describes the old tables answers 200 for the new ones, and then
  // forgets them when its reload of the drop lands. A table made now, whose
  // name is new, can only be known to a reload that started after this one,
  // and reloads finish in the order they started.
  const sentinel = `live_sentinel_${Math.random().toString(36).slice(2, 10)}`;
  await sql.unsafe(
    `CREATE TABLE public.${sentinel} (id integer); GRANT SELECT ON public.${sentinel} TO service_role; NOTIFY pgrst, 'reload schema'`,
  );
  try {
    await waitForPostgrest(stack, sentinel);
  } finally {
    await sql.unsafe(`DROP TABLE IF EXISTS public.${sentinel}`);
  }
  await waitForPostgrest(stack, "live_bookings");
}

/**
 * Waits until PostgREST knows `table`. The schema cache is reloaded on a
 * `NOTIFY`, which is asynchronous: sleeping a fixed time would be a guess.
 */
export async function waitForPostgrest(
  stack: LiveStack,
  table: string,
): Promise<void> {
  await waitFor(`PostgREST to know ${table}`, async () => {
    const answer = await fetch(`${stack.apiUrl}/rest/v1/${table}?limit=0`, {
      headers: {
        apikey: stack.serviceKey,
        Authorization: `Bearer ${stack.serviceKey}`,
      },
    });
    return answer.status === 200 ? true : undefined;
  });
}
