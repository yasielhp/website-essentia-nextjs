import type { SupabaseClient } from "@supabase/supabase-js";
import {
  createStatelessClient,
  supabaseAnonKey,
  databaseOf,
  type Database,
  type Storage,
} from "@/lib/supabase-client";

/**
 * The anonymous client for public data read on the server.
 *
 * Blog posts, reviews, testimonials, the sitemap and the membership plans
 * belong to nobody: they are the same for every visitor and most of them are
 * prerendered.
 *
 * They need their own client for two reasons. The browser client refreshes
 * through `/api/auth/refresh`, a relative URL with no meaning on the server —
 * it hung the blog prerender until the 60s build timeout. And the server
 * client in `insforge-server.ts` reads `cookies()`, which would turn every one
 * of these pages dynamic.
 *
 * Anything that depends on who is asking wants `createInsForgeServerClient()`
 * instead; anything that must bypass RLS wants `getAdminClient()`. It has NO
 * auth surface: the server's calls to Supabase Auth are `createAuthClient()`
 * of `app/lib/auth-client.ts`, which is not in this module because this one is
 * the browser's side of the guards (it holds the public key and nothing else).
 *
 * The client is built on first use, not when the module loads, so a build
 * without the environment can still import it.
 */
export type PublicClient = {
  database: Database;
  storage: Storage;
};

let cached: PublicClient | null = null;

function instance(): PublicClient {
  if (!cached) {
    const client: SupabaseClient = createStatelessClient(supabaseAnonKey());
    cached = { database: databaseOf(client), storage: client.storage };
  }
  return cached;
}

export const insforgePublic: PublicClient = {
  get database() {
    return instance().database;
  },
  get storage() {
    return instance().storage;
  },
};
