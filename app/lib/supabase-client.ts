import { createClient, type SupabaseClient } from "@supabase/supabase-js";

/**
 * What the four wrappers (`insforge.ts`, `insforge-server.ts`,
 * `insforge-public.ts`, `insforge-admin.ts`) share: how a supabase-js client is
 * made here, and the shape they hand out.
 *
 * The wrappers keep the property names callers have always used
 * (`.database.from(...)`, `.storage.from(...)` and, on the server, `.auth`), now
 * backed by `@supabase/supabase-js`. No module outside the wrappers and the
 * tests of the contract imports `@supabase/supabase-js`.
 */

/**
 * The query builder, PostgREST's own client: `from`, the function calls and
 * `schema`. It is the very object supabase-js itself sends `supabase.from()`
 * and its function calls through, so every query carries that client's
 * `apikey` and `Authorization` headers.
 *
 * supabase-js declares it `protected` but it is a stable field of the pinned
 * version (`app/lib/insforge-contract.test.ts` exercises it). It is read with
 * brackets, and never by the name of a database function, on purpose: the
 * guards of `public-definer-functions.test.ts` and `session-types.test.ts`
 * read the source for calls of database functions, and a wrapper that
 * re-exposed them by name would need an exception in each.
 */
export type Database = SupabaseClient["rest"];

/** The `database` of a supabase-js client, as callers have always used it. */
export function databaseOf(client: SupabaseClient): Database {
  return client["rest"];
}

/** Supabase Storage (`from(bucket).upload / download / remove / getPublicUrl`). */
export type Storage = SupabaseClient["storage"];

/** Supabase Auth, for the server-side clients that may use it. */
export type Auth = SupabaseClient["auth"];

/**
 * Supabase Auth's user-facing methods and nothing else: `signInWithPassword`,
 * `verifyOtp`, `refreshSession`, `getUser(jwt)`, `signOut`... The
 * administration API (`admin`) is left out of the type on purpose: only
 * `getAdminClient()` has it.
 */
export type UserAuth = Omit<Auth, "admin">;

/** Supabase Auth's administration API (`auth.admin`), service key only. */
export type AdminAuth = SupabaseClient["auth"]["admin"];

/**
 * Settings of every client made here on the server. Nothing is kept between
 * requests (a server holds many people's sessions at once), nothing is
 * refreshed behind the caller's back, and no session is looked for in a URL.
 */
export const STATELESS_AUTH = {
  persistSession: false,
  autoRefreshToken: false,
  detectSessionInUrl: false,
} as const;

/**
 * PostgREST requests are NOT retried: supabase-js (postgrest 2.x) retries GETs
 * up to three times with a back-off, which the Insforge client never did and
 * which would eat the 3 s deadlines of the booking, coupon and consent paths.
 */
export const NO_RETRY = { retry: false } as const;

/**
 * The public URL of the Supabase API. A literal `process.env.NEXT_PUBLIC_*`
 * read, so Next inlines it in the browser bundle.
 */
export function supabaseUrl(): string {
  const value = process.env.NEXT_PUBLIC_SUPABASE_URL;
  if (!value) {
    throw new Error(
      "Missing required environment variable: NEXT_PUBLIC_SUPABASE_URL. See env.example.",
    );
  }
  return value;
}

/** The public (anon) key. Safe for the browser. */
export function supabaseAnonKey(): string {
  const value = process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY;
  if (!value) {
    throw new Error(
      "Missing required environment variable: NEXT_PUBLIC_SUPABASE_ANON_KEY. See env.example.",
    );
  }
  return value;
}

/** The service-role key. SERVER ONLY: no `NEXT_PUBLIC_` prefix on purpose. */
export function supabaseServiceRoleKey(): string {
  const value = process.env.SUPABASE_SERVICE_ROLE_KEY;
  if (!value) {
    throw new Error(
      "Missing required environment variable: SUPABASE_SERVICE_ROLE_KEY. See env.example.",
    );
  }
  return value;
}

/** A stateless client (see `STATELESS_AUTH`) with the given key. */
export function createStatelessClient(
  key: string,
  extraHeaders?: Record<string, string>,
): SupabaseClient {
  return createClient(supabaseUrl(), key, {
    auth: STATELESS_AUTH,
    db: NO_RETRY,
    ...(extraHeaders ? { global: { headers: extraHeaders } } : {}),
  });
}
