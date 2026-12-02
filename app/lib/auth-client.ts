import {
  createStatelessClient,
  supabaseAnonKey,
  supabaseServiceRoleKey,
  type UserAuth,
} from "@/lib/supabase-client";

/**
 * The way the SERVER reaches Supabase Auth's user-facing methods
 * (`signInWithPassword`, `verifyOtp`, `refreshSession`, `getUser(jwt)`,
 * `signOut`...): a NEW stateless client on every call.
 *
 * SERVER ONLY. It reads `SUPABASE_SERVICE_ROLE_KEY` (no `NEXT_PUBLIC_` prefix:
 * a browser bundle that reached this module would find no key and throw, never
 * leak one), so no module on the browser's side may import it:
 * `public-definer-functions.test.ts` pins `auth-client.ts` and the server's auth
 * code out of the browser's side, and `supabase-guard.test.ts` pins which
 * modules may ask for the service key.
 *
 * WHY THE SERVICE KEY IS THE `apikey` OF EVERY ONE OF THESE CALLS. The browser
 * never talks to GoTrue (it only talks to PostgREST and Storage with the user's
 * token): every sign-in, refresh, verification and `getUser` runs here, in the
 * site's own routes, after the site's lock, throttles and attempt limits. The
 * public key is in every visitor's JavaScript, so a gateway that lets it into
 * `/auth/v1/*` lets anybody skip all of that: the password grant with no lock,
 * six-digit codes tried with no attempt limit, and GoTrue's own mail endpoints,
 * which answer differently for an address with an account than for one without
 * (an oracle of the customers). The gateway therefore admits only the service
 * role to `/auth/v1/*` (plan, phase 1), and this is the one place that sends
 * it there.
 *
 * ONLY THE `apikey` CHANGES. The client is still made with the PUBLIC key, so
 * the `Authorization` bearer GoTrue sees is the anon JWT, exactly as before:
 * GoTrue decides what a call may do by that bearer (the administration API
 * answers 403 `not_admin` to it) and does not read `apikey`. A client holding
 * the service JWT as its bearer would have a working `admin` surface; this one
 * has none, and its type leaves `admin` out (`UserAuth`). The administration
 * API is `getAdminClient().auth.admin`, in `app/lib/insforge-admin.ts`.
 *
 * A fresh client on every call, never shared: those methods keep the resulting
 * session in the client's memory, and a shared one would hand one visitor's
 * session to the next request. Call it, use it once, drop it. The caller writes
 * the cookies; the client keeps nothing.
 *
 * It has a module of its own, and not `insforge-public.ts`, because
 * `public-definer-functions.test.ts` treats every module that imports
 * `@/lib/insforge-public` as the browser's side. The tests of the server's auth
 * code replace THIS module.
 */
export function createAuthClient(): UserAuth {
  return createStatelessClient(supabaseAnonKey(), {
    apikey: supabaseServiceRoleKey(),
  }).auth;
}
