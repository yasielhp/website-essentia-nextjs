import { cookies } from "next/headers";
import { createAuthClient } from "@/lib/auth-client";
import { ACCESS_TOKEN_COOKIE } from "@/lib/session-cookies";
import {
  createStatelessClient,
  supabaseAnonKey,
  type UserAuth,
  databaseOf,
  type Database,
  type Storage,
} from "@/lib/supabase-client";

/**
 * The per-request client for Server Components, Server Actions and Route
 * Handlers.
 *
 * It reads the access-token cookie and sends it as the bearer token of every
 * request this client makes (PostgREST, Storage and Auth), so row level
 * security sees the caller. With no cookie it acts as an anonymous visitor
 * (the public key). The refresh token stays server-owned and is never handed
 * to it; an expired access token is NOT refreshed here (`proxy.ts` does that
 * before the page renders), so the query is refused as `JWT expired`.
 *
 * `accessToken` is the token the client sends, or null: use it to ask who the
 * caller is. `auth.getUser()` with NO argument finds no session on a stateless
 * client; pass the token: `client.auth.getUser(client.accessToken ?? "")`
 * (it asks the Supabase Auth server, which is what makes the answer
 * verified). `auth` is NOT this client's own: it is `createAuthClient()`
 * (`app/lib/auth-client.ts`, made on first use), because the gateway admits
 * only the service key to `/auth/v1/*` and this client carries the public one.
 *
 * For admin work that must not run as the caller, use `getAdminClient()` in
 * `app/lib/insforge-admin.ts` instead.
 */
export type ServerClient = {
  database: Database;
  storage: Storage;
  auth: UserAuth;
  /** The access token sent with every request, or null for a visitor. */
  accessToken: string | null;
};

export async function createInsForgeServerClient(): Promise<ServerClient> {
  const store = await cookies();
  const accessToken = store.get(ACCESS_TOKEN_COOKIE)?.value || null;

  const client = createStatelessClient(
    supabaseAnonKey(),
    accessToken ? { Authorization: `Bearer ${accessToken}` } : undefined,
  );

  let auth: UserAuth | null = null;
  return {
    database: databaseOf(client),
    storage: client.storage,
    get auth() {
      auth ??= createAuthClient();
      return auth;
    },
    accessToken,
  };
}
