/**
 * Centralised, validated access to environment variables.
 *
 * Every module used to read `process.env.X!` inline, which silently produced
 * `undefined` at runtime when a variable was missing. These helpers fail loudly
 * instead, and give a single place to see what the app depends on.
 *
 * The Supabase connection (URL, anon key, service-role key) is read, and
 * validated, in `app/lib/supabase-client.ts`, the one module that builds the
 * clients. What is here is what is not about the database: the public origin
 * of the app and the secrets that sign cookies and OAuth state.
 *
 * SERVER ONLY for the secrets: never import this module from a Client
 * Component.
 */

/**
 * Public origin of the app, used for absolute URLs in emails, webhooks,
 * OAuth redirects and payment return URLs.
 *
 * Previously duplicated as a local `getAppUrl()` in four different files.
 */
export function getAppUrl(): string {
  if (process.env.NEXT_PUBLIC_APP_URL) return process.env.NEXT_PUBLIC_APP_URL;
  if (process.env.VERCEL_URL) return `https://${process.env.VERCEL_URL}`;
  return "http://localhost:3000";
}

const PUBLIC_SITE = "https://www.essentiawellnessclub.com";

/**
 * The origin a campaign's links are written with. The same, except that a
 * campaign sent from somebody's own computer, or from a preview deployment,
 * writes to real people from the real database: their links (the unsubscribe
 * one above all) must open for them, so they are the live site's. On
 * 2026-12-25 one went out to 35 people pointing at `localhost`.
 */
export function getCampaignUrl(): string {
  const url = getAppUrl();
  const host = URL.canParse(url) ? new URL(url).hostname : "";
  const reachable =
    host.includes(".") &&
    !host.endsWith(".vercel.app") &&
    !/^[\d.]+$/.test(host);
  return reachable ? url : PUBLIC_SITE;
}

/**
 * What a signing secret is for. `agent-key` does not sign: it is the secret
 * the key that SEALS the WhatsApp agent's model key is derived from
 * (`app/lib/whatsapp/agent/key-cipher.ts`).
 */
export type SigningPurpose = "booking-claim" | "oauth-state" | "agent-key";

/**
 * The variables each purpose reads, in the order it reads them. The first is
 * its own, the second is the other purpose's (so one secret set for either
 * serves both), and the last is the service-role key, a last resort that only
 * exists so a deployment that set neither still signs with something only the
 * server knows. Set the two own secrets, with DIFFERENT values, before the
 * cutover: then nothing that is signed here depends on a service key, and the
 * key can be rotated without every claim in flight losing its signature.
 */
export const SIGNING_SECRET_VARIABLES: Record<
  SigningPurpose,
  readonly string[]
> = {
  "booking-claim": [
    "BOOKING_CLAIM_SECRET",
    "OAUTH_STATE_SECRET",
    "SUPABASE_SERVICE_ROLE_KEY",
  ],
  "oauth-state": [
    "OAUTH_STATE_SECRET",
    "BOOKING_CLAIM_SECRET",
    "SUPABASE_SERVICE_ROLE_KEY",
  ],
  "agent-key": [
    "OAUTH_STATE_SECRET",
    "BOOKING_CLAIM_SECRET",
    "SUPABASE_SERVICE_ROLE_KEY",
  ],
};

/**
 * EVERY secret of a purpose's chain that is set, in the chain's order (the
 * first is what `signingSecret` answers), without repeats. For what must still
 * be read after the environment changed: something sealed with the service
 * key, on a deployment that later sets `OAUTH_STATE_SECRET`, is still opened
 * by trying each. Empty when none is set; it never throws.
 */
export function signingSecretCandidates(purpose: SigningPurpose): string[] {
  const found: string[] = [];
  for (const name of SIGNING_SECRET_VARIABLES[purpose]) {
    const value = process.env[name];
    if (value && !found.includes(value)) found.push(value);
  }
  return found;
}

/**
 * The secret that signs the cookie tying a public booking to its browser
 * (`booking-claim`, `app/lib/bookings/draft-claim.ts`) or the `state` of the
 * Google Calendar OAuth round trip (`oauth-state`, `app/lib/oauth-state.ts`).
 *
 * The first of `SIGNING_SECRET_VARIABLES` that is set and not empty (a
 * variable left empty in a copied `.env` is no secret). When none is, it
 * throws an error that NAMES the variables and never includes a value.
 * Read on every call, so a test can set and clear the variables.
 */
export function signingSecret(purpose: SigningPurpose): string {
  const names = SIGNING_SECRET_VARIABLES[purpose];
  for (const name of names) {
    const value = process.env[name];
    if (value) return value;
  }
  throw new Error(
    `Missing signing secret for ${purpose}: set ${names.join(", ")} (the first that is set is used; set BOOKING_CLAIM_SECRET and OAUTH_STATE_SECRET, with different random values, so it never depends on the service-role key). See env.example.`,
  );
}
