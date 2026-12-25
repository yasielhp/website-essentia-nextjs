import {
  afterAll,
  beforeAll,
  beforeEach,
  describe,
  expect,
  mock,
  test,
} from "bun:test";
import { pkceChallenge, sha256Hex } from "@/lib/oauth/core";
import { installHarness, type Harness } from "@/lib/testing/harness";

/**
 * The way an assistant gets into the MCP server, end to end: registration,
 * consent, code for tokens, refresh and use. The real routes, action and
 * `oauth/server.ts`, with the database and the session replaced.
 */

let h: Harness;
let session: { user: { id: string } | null; role: string | null };
const realAuth = { ...(await import("@/actions/auth")) };
let register: typeof import("./register/route").POST;
let token: typeof import("./token/route").POST;
let decide: (typeof import("@/actions/oauth"))["decideAuthorization"];
let server: typeof import("@/lib/oauth/server");

const REDIRECT = "https://assistant.example.test/callback";
const VERIFIER = "v".repeat(64);
const beforeUrl = process.env.NEXT_PUBLIC_APP_URL;

beforeAll(async () => {
  process.env.NEXT_PUBLIC_APP_URL = "https://shop.example.test";
  h = await installHarness("oauth-flow");
  mock.module("@/actions/auth", () => ({
    ...realAuth,
    getSessionUser: async () => session,
  }));
  ({ POST: register } = await import("./register/route"));
  ({ POST: token } = await import("./token/route"));
  // A copy of its own: `authorize-consent.test.tsx` replaces the action and
  // puts back the module namespace, which is by then the replacement.
  const fresh = "../../actions/oauth.ts?flow";
  ({ decideAuthorization: decide } = await import(fresh));
  server = await import("@/lib/oauth/server");
});

afterAll(() => {
  h.restore();
  mock.module("@/actions/auth", () => realAuth);
  if (beforeUrl === undefined) delete process.env.NEXT_PUBLIC_APP_URL;
  else process.env.NEXT_PUBLIC_APP_URL = beforeUrl;
});

beforeEach(() => {
  h.as("admin");
  h.reset({ oauth_clients: [], oauth_codes: [], oauth_tokens: [] });
  session = { user: { id: h.as("admin").id }, role: "admin" };
});

const registration = (body: unknown) =>
  register(
    new Request("https://shop.example.test/api/oauth/register", {
      method: "POST",
      body: JSON.stringify(body),
    }),
  );

const exchange = (form: Record<string, string>) =>
  token(
    new Request("https://shop.example.test/api/oauth/token", {
      method: "POST",
      body: new URLSearchParams(form).toString(),
    }),
  );

async function client() {
  const res = await registration({ redirect_uris: [REDIRECT] });
  return (await res.json()).client_id as string;
}

async function code(clientId: string) {
  const answer = await decide({
    decision: "allow",
    clientId,
    redirectUri: REDIRECT,
    codeChallenge: pkceChallenge(VERIFIER),
  });
  return new URL(answer.url!).searchParams.get("code")!;
}

const trade = (clientId: string, value: string, extra = {}) =>
  exchange({
    grant_type: "authorization_code",
    client_id: clientId,
    code: value,
    redirect_uri: REDIRECT,
    code_verifier: VERIFIER,
    ...extra,
  });

describe("registration", () => {
  test("only https or the machine's own loopback may be a return address", async () => {
    for (const uri of [
      "http://assistant.example.test/cb",
      "javascript:alert(1)",
      "https://u:p@assistant.example.test/cb",
    ]) {
      expect((await registration({ redirect_uris: [uri] })).status).toBe(400);
    }
    expect((await registration({ redirect_uris: [] })).status).toBe(400);
    expect(h.state.writes).toEqual([]);
  });
});

describe("consent", () => {
  for (const [who, role] of [
    ["nobody", null],
    ["a client", "contact"],
    ["a partner", "partner"],
  ] as const) {
    test(`${who} cannot approve a connection`, async () => {
      const clientId = await client();
      session = { user: role ? { id: "u" } : null, role };
      const answer = await decide({
        decision: "allow",
        clientId,
        redirectUri: REDIRECT,
        codeChallenge: pkceChallenge(VERIFIER),
      });
      expect(answer).toEqual({ url: null, error: "forbidden" });
      expect(h.rows("oauth_codes")).toEqual([]);
    });
  }

  test("a return address the client did not register gets nothing, not even a redirect", async () => {
    const clientId = await client();
    for (const decision of ["allow", "deny"] as const) {
      expect(
        await decide({
          decision,
          clientId,
          redirectUri: "https://evil.example.test/cb",
          codeChallenge: pkceChallenge(VERIFIER),
        }),
      ).toEqual({ url: null, error: "invalid" });
    }
  });
});

describe("the token endpoint", () => {
  test("a code is exchanged once, and only the digests are kept", async () => {
    const clientId = await client();
    const value = await code(clientId);
    const first = await trade(clientId, value);
    expect(first.status).toBe(200);
    expect(first.headers.get("cache-control")).toBe("no-store");
    const tokens = await first.json();
    expect(JSON.stringify(h.state.tables)).not.toContain(tokens.access_token);
    expect(JSON.stringify(h.state.tables)).not.toContain(tokens.refresh_token);
    expect(JSON.stringify(h.state.tables)).not.toContain(value);

    const again = await trade(clientId, value);
    expect(again.status).toBe(400);
    expect(await again.json()).toEqual({ error: "invalid_grant" });
  });

  test("another client, another return address or another verifier gets nothing", async () => {
    const clientId = await client();
    const value = await code(clientId);
    for (const extra of [
      { client_id: "somebody-else" },
      { redirect_uri: `${REDIRECT}/x` },
      { code_verifier: "w".repeat(64) },
    ]) {
      expect((await trade(clientId, value, extra)).status).toBe(400);
    }
    expect(h.rows("oauth_tokens")).toEqual([]);
  });

  test("a refresh token is spent once", async () => {
    const clientId = await client();
    const tokens = await (await trade(clientId, await code(clientId))).json();
    const form = {
      grant_type: "refresh_token",
      client_id: clientId,
      refresh_token: tokens.refresh_token,
    };
    expect((await exchange(form)).status).toBe(200);
    expect((await exchange(form)).status).toBe(400);
    expect(await server.verifyAccessToken(tokens.access_token)).toBeNull();
  });

  test("whoever stops being of the team loses her connection at once", async () => {
    const clientId = await client();
    const tokens = await (await trade(clientId, await code(clientId))).json();
    expect((await server.verifyAccessToken(tokens.access_token))?.role).toBe(
      "admin",
    );
    h.rows("profiles").find((p) => p.id === h.as("admin").id)!.role = "contact";
    expect(await server.verifyAccessToken(tokens.access_token)).toBeNull();
  });

  test("an expired access token is nobody", async () => {
    const clientId = await client();
    const tokens = await (await trade(clientId, await code(clientId))).json();
    const row = h
      .rows("oauth_tokens")
      .find((r) => r.token_hash === sha256Hex(tokens.access_token))!;
    row.expires_at = "2000-01-01T00:00:00Z";
    expect(await server.verifyAccessToken(tokens.access_token)).toBeNull();
  });
});
