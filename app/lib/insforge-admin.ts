import type { SupabaseClient } from "@supabase/supabase-js";
import {
  createStatelessClient,
  supabaseServiceRoleKey,
  type AdminAuth,
  databaseOf,
  type Database,
  type Storage,
} from "@/lib/supabase-client";

/**
 * Admin (service-role key) client: bypasses RLS.
 *
 * SERVER ONLY. Never import this from a Client Component: it reads
 * `SUPABASE_SERVICE_ROLE_KEY`, which has no `NEXT_PUBLIC_` prefix, so any
 * client bundle that reaches it would break the build rather than leak the
 * key.
 *
 * Replaces 18 hand-rolled copies of `getAdminClient()` that were scattered
 * across actions and route handlers. The instance is memoised per server
 * runtime, so we no longer allocate a new HTTP client on every request.
 *
 * Its `auth` is ONLY the administration API (`auth.admin.createUser`,
 * `updateUserById`, `generateLink`, `getUserById`, `listUsers`,
 * `deleteUser`...). The ordinary auth methods (`signInWithPassword`,
 * `signUp`, `verifyOtp`, `refreshSession`) are deliberately not here: this
 * client is shared by every request of the instance, and a sign-in on it would
 * keep that user's session in its memory and make every later query run as
 * that user instead of as the service role. Use `createAuthClient()` of
 * `app/lib/insforge-public.ts` for those, which makes a new client each time.
 */
export type AdminClient = {
  database: Database;
  storage: Storage;
  auth: { admin: AdminAuth };
};

let cached: AdminClient | null = null;

function build(client: SupabaseClient): AdminClient {
  return {
    database: databaseOf(client),
    storage: client.storage,
    auth: { admin: client.auth.admin },
  };
}

export function getAdminClient(): AdminClient {
  if (!cached) {
    cached = build(createStatelessClient(supabaseServiceRoleKey()));
  }
  return cached;
}
