import { createClient } from "@supabase/supabase-js";
import { sharedBrowserTokens } from "@/lib/browser-token";
import {
  NO_RETRY,
  supabaseAnonKey,
  supabaseUrl,
  databaseOf,
  type Database,
  type Storage,
} from "@/lib/supabase-client";

/**
 * The browser client.
 *
 * It reads the `essentia_access_token` cookie — set on this domain, so Safari
 * and private windows keep it — and refreshes through `/api/auth/refresh` when
 * that token is missing or about to expire (`app/lib/browser-token.ts`).
 *
 * It has NO auth surface at all: supabase-js disables `auth` when the token
 * comes from the `accessToken` option, and the browser never holds the refresh
 * token. Signing in, signing up and signing out run on the server in
 * `app/actions/auth.ts`, because only the server can write the httpOnly
 * refresh cookie, and who is signed in is asked of a Server Action
 * (`getSessionUser`).
 *
 * The supabase-js client is built on the first query, not when the module
 * loads: it asks for the token once as it is created. The token provider
 * itself (`sharedBrowserTokens`) is made when the module loads in a browser,
 * so it notes whether the page came with a session before anything can expire;
 * that makes no request, and a visitor with no session never makes one.
 */
export type BrowserClient = {
  database: Database;
  storage: Storage;
};

let cached: BrowserClient | null = null;

function instance(): BrowserClient {
  if (!cached) {
    const client = createClient(supabaseUrl(), supabaseAnonKey(), {
      accessToken: sharedBrowserTokens(),
      db: NO_RETRY,
    });
    cached = { database: databaseOf(client), storage: client.storage };
  }
  return cached;
}

if (typeof document !== "undefined") sharedBrowserTokens();

export const insforge: BrowserClient = {
  get database() {
    return instance().database;
  },
  get storage() {
    return instance().storage;
  },
};
