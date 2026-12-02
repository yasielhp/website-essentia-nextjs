import {
  afterAll,
  beforeAll,
  beforeEach,
  describe,
  expect,
  mock,
  test,
} from "bun:test";

/**
 * The contract of the four wrappers, run on the REAL `@supabase/supabase-js`
 * with `globalThis.fetch` replaced. It proves which URL, which headers and
 * which body leave the client, and the shape of what comes back. It does NOT
 * prove anything about a real GoTrue, PostgREST or Storage server: there is
 * none here.
 */

const URL_BASE = "https://api.example.test";
const ANON = "anon-key-for-tests";
const SERVICE = "service-key-for-tests";

const savedEnv = {
  url: process.env.NEXT_PUBLIC_SUPABASE_URL,
  anon: process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY,
  service: process.env.SUPABASE_SERVICE_ROLE_KEY,
};
process.env.NEXT_PUBLIC_SUPABASE_URL = URL_BASE;
process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY = ANON;
process.env.SUPABASE_SERVICE_ROLE_KEY = SERVICE;

type Call = {
  url: string;
  method: string;
  headers: Headers;
  body: string | null;
};
const calls: Call[] = [];
let reply: (call: Call) => Response = () => Response.json([]);

const realFetch = globalThis.fetch;
const fakeFetch = async (input: unknown, init?: RequestInit) => {
  const call: Call = {
    url: String(input instanceof Request ? input.url : input),
    method: init?.method ?? "GET",
    headers: new Headers(init?.headers),
    body: typeof init?.body === "string" ? init.body : null,
  };
  calls.push(call);
  return reply(call);
};

function jwt(exp: number): string {
  const b64 = (v: unknown) =>
    Buffer.from(JSON.stringify(v)).toString("base64url");
  return `${b64({ alg: "HS256" })}.${b64({ exp, sub: "user-1" })}.sig`;
}
const NOW_S = Math.floor(Date.now() / 1000);
const USER_TOKEN = jwt(NOW_S + 3600);

const realHeaders = await import("next/headers");
let cookieJar: Record<string, string> = {};
mock.module("next/headers", () => ({
  ...realHeaders,
  cookies: async () => ({
    get: (name: string) =>
      name in cookieJar ? { name, value: cookieJar[name] } : undefined,
  }),
}));

const { getAdminClient } = await import("@/lib/insforge-admin");
const insforgePublicModule = await import("@/lib/insforge-public");
const { insforgePublic } = insforgePublicModule;
const { createAuthClient } = await import("@/lib/auth-client");
const { createInsForgeServerClient } = await import("@/lib/insforge-server");

beforeAll(() => {
  globalThis.fetch = fakeFetch as unknown as typeof fetch;
});
afterAll(() => {
  globalThis.fetch = realFetch;
  mock.module("next/headers", () => realHeaders);
  const restore = (key: string, value: string | undefined) => {
    if (value === undefined) delete process.env[key];
    else process.env[key] = value;
  };
  restore("NEXT_PUBLIC_SUPABASE_URL", savedEnv.url);
  restore("NEXT_PUBLIC_SUPABASE_ANON_KEY", savedEnv.anon);
  restore("SUPABASE_SERVICE_ROLE_KEY", savedEnv.service);
  delete (globalThis as { document?: unknown }).document;
});
beforeEach(() => {
  calls.length = 0;
  reply = () => Response.json([]);
  cookieJar = {};
});

const bearer = (call: Call) => call.headers.get("authorization");

describe("getAdminClient", () => {
  test("is memoised and sends the service key as apikey and bearer", async () => {
    expect(getAdminClient()).toBe(getAdminClient());
    const { data, error } = await getAdminClient()
      .database.from("coupons")
      .select("id, code")
      .eq("code", "ABC");
    expect(error).toBeNull();
    expect(data).toEqual([]);
    expect(calls).toHaveLength(1);
    expect(calls[0].url).toBe(
      `${URL_BASE}/rest/v1/coupons?select=id%2Ccode&code=eq.ABC`,
    );
    expect(calls[0].headers.get("apikey")).toBe(SERVICE);
    expect(bearer(calls[0])).toBe(`Bearer ${SERVICE}`);
  });

  test("rpc posts the arguments as JSON", async () => {
    reply = () => Response.json("ok");
    const { data, error } = await getAdminClient().database.rpc(
      "reserve_coupon",
      {
        p_coupon_id: "c1",
      },
    );
    expect(error).toBeNull();
    expect(data).toBe("ok");
    expect(calls[0].method).toBe("POST");
    expect(calls[0].url).toBe(`${URL_BASE}/rest/v1/rpc/reserve_coupon`);
    expect(JSON.parse(calls[0].body ?? "")).toEqual({ p_coupon_id: "c1" });
  });

  test("a PostgREST error comes back as { data: null, error } with code and message", async () => {
    reply = () =>
      Response.json(
        {
          code: "23P01",
          message: "conflicting key value",
          details: null,
          hint: null,
        },
        { status: 409 },
      );
    const { data, error } = await getAdminClient()
      .database.from("bookings")
      .update({ status: "confirmed" })
      .eq("id", "b1");
    expect(data).toBeNull();
    expect(error?.code).toBe("23P01");
    expect(error?.message).toBe("conflicting key value");
  });

  test("maybeSingle with no row is data null and no error", async () => {
    reply = () => Response.json([]);
    const { data, error } = await getAdminClient()
      .database.from("profiles")
      .select("role")
      .eq("id", "x")
      .maybeSingle();
    expect(error).toBeNull();
    expect(data).toBeNull();
  });

  test("a head count reads the total from Content-Range", async () => {
    reply = () =>
      new Response(null, {
        status: 200,
        headers: { "content-range": "0-0/7" },
      });
    const { count, error } = await getAdminClient()
      .database.from("contacts")
      .select("id", { count: "exact", head: true });
    expect(error).toBeNull();
    expect(count).toBe(7);
    expect(calls[0].method).toBe("HEAD");
  });

  test("transient failures are NOT retried (the 3 s deadlines depend on it)", async () => {
    reply = () => new Response("unavailable", { status: 503 });
    await getAdminClient().database.from("contacts").select("id");
    expect(calls).toHaveLength(1);
  });

  test("auth is the administration API and nothing else", () => {
    const auth = getAdminClient().auth as Record<string, unknown>;
    expect(Object.keys(auth)).toEqual(["admin"]);
    const admin = auth.admin as Record<string, unknown>;
    for (const method of [
      "createUser",
      "updateUserById",
      "generateLink",
      "getUserById",
      "listUsers",
      "deleteUser",
    ]) {
      expect(typeof admin[method]).toBe("function");
    }
  });

  test("admin.generateLink posts to the admin endpoint with the service key", async () => {
    reply = () =>
      Response.json({
        action_link: "https://x/verify?token=t",
        email_otp: "123456",
        hashed_token: "hash",
        redirect_to: "",
        verification_type: "recovery",
        id: "u1",
        email: "a@b.co",
      });
    const { data, error } = await getAdminClient().auth.admin.generateLink({
      type: "recovery",
      email: "a@b.co",
    });
    expect(error).toBeNull();
    expect(data.properties?.hashed_token).toBe("hash");
    expect(calls[0].url).toBe(`${URL_BASE}/auth/v1/admin/generate_link`);
    expect(bearer(calls[0])).toBe(`Bearer ${SERVICE}`);
  });

  test("storage: upload, download, remove and the public url", async () => {
    const storage = getAdminClient().storage;
    reply = () => Response.json({ Key: "blog/a.webp", Id: "1" });
    const up = await storage
      .from("blog")
      .upload("posts/a.webp", new Blob(["x"], { type: "image/webp" }), {
        upsert: true,
        contentType: "image/webp",
      });
    expect(up.error).toBeNull();
    expect(calls[0].method).toBe("POST");
    expect(calls[0].url).toBe(
      `${URL_BASE}/storage/v1/object/blog/posts/a.webp`,
    );
    expect(calls[0].headers.get("x-upsert")).toBe("true");
    expect(bearer(calls[0])).toBe(`Bearer ${SERVICE}`);

    // today -> after: remove takes an ARRAY of paths now.
    reply = () => Response.json([]);
    await storage.from("consents").remove(["c1/1.png"]);
    expect(calls[1].method).toBe("DELETE");
    expect(JSON.parse(calls[1].body ?? "")).toEqual({ prefixes: ["c1/1.png"] });

    // today -> after: getPublicUrl answers { data: { publicUrl } } only.
    const pub = storage.from("blog").getPublicUrl("posts/a.webp");
    expect(pub.data.publicUrl).toBe(
      `${URL_BASE}/storage/v1/object/public/blog/posts/a.webp`,
    );

    reply = () => new Response("png-bytes", { status: 200 });
    const down = await storage.from("consents").download("c1/1.png");
    expect(down.error).toBeNull();
    expect(await down.data?.text()).toBe("png-bytes");
    expect(calls[2].url).toBe(
      `${URL_BASE}/storage/v1/object/consents/c1/1.png`,
    );
  });
});

describe("insforgePublic", () => {
  test("is built on first use: its members are getters", () => {
    expect(
      typeof Object.getOwnPropertyDescriptor(insforgePublic, "database")?.get,
    ).toBe("function");
  });

  test("queries with the anon key as apikey and bearer", async () => {
    await insforgePublic.database.from("blog_posts").select("id").limit(1);
    expect(calls[0].headers.get("apikey")).toBe(ANON);
    expect(bearer(calls[0])).toBe(`Bearer ${ANON}`);
    expect(calls[0].url).toBe(
      `${URL_BASE}/rest/v1/blog_posts?select=id&limit=1`,
    );
  });

  test("has no auth surface, and no module of the browser's side can reach one", () => {
    expect("auth" in insforgePublic).toBe(false);
    // `createAuthClient` sends the SERVICE key: it lives in `auth-client.ts`,
    // which the browser's side must never import (see its header).
    expect("createAuthClient" in (insforgePublicModule as object)).toBe(false);
  });
});

describe("createAuthClient", () => {
  const session = {
    access_token: USER_TOKEN,
    token_type: "bearer",
    expires_in: 3600,
    refresh_token: "refresh-1",
    user: {
      id: "user-1",
      aud: "authenticated",
      email: "a@b.co",
      app_metadata: {},
      user_metadata: {},
      created_at: "2026-01-01T00:00:00Z",
    },
  };

  test("signInWithPassword hits the password grant: the SERVICE key is the apikey (the gateway admits only it to /auth/v1), the bearer is still the PUBLIC key", async () => {
    reply = () => Response.json(session);
    const { data, error } = await createAuthClient().signInWithPassword({
      email: "a@b.co",
      password: "secret1",
    });
    expect(error).toBeNull();
    expect(data.session?.access_token).toBe(USER_TOKEN);
    expect(data.session?.refresh_token).toBe("refresh-1");
    expect(calls[0].url).toBe(`${URL_BASE}/auth/v1/token?grant_type=password`);
    expect(calls[0].headers.get("apikey")).toBe(SERVICE);
    expect(bearer(calls[0])).toBe(`Bearer ${ANON}`);
  });

  test("it has no administration surface: an admin call from it carries the PUBLIC bearer, never the service JWT", async () => {
    reply = () =>
      Response.json(
        { code: "not_admin", message: "User not allowed" },
        { status: 403 },
      );
    const client = createAuthClient() as unknown as {
      admin: {
        listUsers: (p: { page: number; perPage: number }) => Promise<unknown>;
      };
    };
    await client.admin.listUsers({ page: 1, perPage: 1 });
    expect(calls[0].url).toContain(`${URL_BASE}/auth/v1/admin/users`);
    // The gateway sees the service key as `apikey` and lets the call in; what
    // GoTrue decides by is the bearer, and that one is the public key's.
    expect(calls[0].headers.get("apikey")).toBe(SERVICE);
    expect(bearer(calls[0])).toBe(`Bearer ${ANON}`);
    expect(bearer(calls[0])).not.toContain(SERVICE);
  });

  test("with no service key it fails loudly and sends nothing", () => {
    const saved = process.env.SUPABASE_SERVICE_ROLE_KEY;
    delete process.env.SUPABASE_SERVICE_ROLE_KEY;
    try {
      expect(() => createAuthClient()).toThrow(
        "Missing required environment variable: SUPABASE_SERVICE_ROLE_KEY",
      );
    } finally {
      process.env.SUPABASE_SERVICE_ROLE_KEY = saved;
    }
    expect(calls).toHaveLength(0);
  });

  test("every call is a new client: one sign-in never leaks into the next", async () => {
    reply = () => Response.json(session);
    const first = createAuthClient();
    await first.signInWithPassword({ email: "a@b.co", password: "secret1" });
    const second = createAuthClient();
    expect(second).not.toBe(first);
    expect((await second.getSession()).data.session).toBeNull();
  });

  test("a sign-in never changes the admin client's credentials", async () => {
    reply = () => Response.json(session);
    await createAuthClient().signInWithPassword({
      email: "a@b.co",
      password: "secret1",
    });
    calls.length = 0;
    reply = () => Response.json([]);
    await getAdminClient().database.from("contacts").select("id");
    expect(bearer(calls[0])).toBe(`Bearer ${SERVICE}`);
  });

  test("refreshSession works from the refresh token alone, with nothing kept", async () => {
    reply = () => Response.json(session);
    const { data, error } = await createAuthClient().refreshSession({
      refresh_token: "refresh-1",
    });
    expect(error).toBeNull();
    expect(data.session?.access_token).toBe(USER_TOKEN);
    expect(calls[0].url).toBe(
      `${URL_BASE}/auth/v1/token?grant_type=refresh_token`,
    );
    expect(calls[0].headers.get("apikey")).toBe(SERVICE);
    expect(JSON.parse(calls[0].body ?? "")).toEqual({
      refresh_token: "refresh-1",
    });
  });

  test("getUser(jwt) asks the auth server and answers { data: { user } }", async () => {
    reply = () => Response.json(session.user);
    const { data, error } = await createAuthClient().getUser(USER_TOKEN);
    expect(error).toBeNull();
    expect(data.user?.id).toBe("user-1");
    expect(data.user?.email).toBe("a@b.co");
    expect(calls[0].url).toBe(`${URL_BASE}/auth/v1/user`);
    expect(calls[0].headers.get("apikey")).toBe(SERVICE);
    expect(bearer(calls[0])).toBe(`Bearer ${USER_TOKEN}`);
  });
});

describe("createInsForgeServerClient", () => {
  test("with the access cookie, every service sends the caller's token", async () => {
    cookieJar = { essentia_access_token: USER_TOKEN };
    const client = await createInsForgeServerClient();
    expect(client.accessToken).toBe(USER_TOKEN);

    await client.database.from("profiles").select("role").eq("id", "user-1");
    expect(bearer(calls[0])).toBe(`Bearer ${USER_TOKEN}`);
    expect(calls[0].headers.get("apikey")).toBe(ANON);

    reply = () => Response.json([]);
    await client.storage.from("events").list("a");
    expect(bearer(calls[1])).toBe(`Bearer ${USER_TOKEN}`);

    reply = () =>
      Response.json({
        id: "user-1",
        aud: "authenticated",
        email: "a@b.co",
        app_metadata: {},
        user_metadata: {},
        created_at: "2026-01-01T00:00:00Z",
      });
    const { data, error } = await client.auth.getUser(client.accessToken ?? "");
    expect(error).toBeNull();
    expect(data.user?.id).toBe("user-1");
    expect(bearer(calls[2])).toBe(`Bearer ${USER_TOKEN}`);
    // Its `auth` is the server's auth client (the gateway admits only the
    // service key to /auth/v1); PostgREST and Storage keep the public key.
    expect(calls[2].headers.get("apikey")).toBe(SERVICE);
    expect(calls[0].headers.get("apikey")).toBe(ANON);
    expect(calls[1].headers.get("apikey")).toBe(ANON);
  });

  test("its auth is made on first use and is the same object afterwards", async () => {
    const client = await createInsForgeServerClient();
    expect(client.auth).toBe(client.auth);
    const other = await createInsForgeServerClient();
    expect(other.auth).not.toBe(client.auth);
  });

  test("with no cookie it is an anonymous visitor", async () => {
    const client = await createInsForgeServerClient();
    expect(client.accessToken).toBeNull();
    await client.database.from("blog_posts").select("id");
    expect(bearer(calls[0])).toBe(`Bearer ${ANON}`);
  });

  test("the legacy Insforge cookie is not a session", async () => {
    cookieJar = { insforge_access_token: USER_TOKEN };
    const client = await createInsForgeServerClient();
    expect(client.accessToken).toBeNull();
  });

  test("an empty cookie is no token", async () => {
    cookieJar = { essentia_access_token: "" };
    expect((await createInsForgeServerClient()).accessToken).toBeNull();
  });

  test("two requests with two cookies never share a token", async () => {
    cookieJar = { essentia_access_token: "token-a" };
    const a = await createInsForgeServerClient();
    cookieJar = { essentia_access_token: "token-b" };
    const b = await createInsForgeServerClient();
    await a.database.from("profiles").select("id");
    await b.database.from("profiles").select("id");
    expect(bearer(calls[0])).toBe("Bearer token-a");
    expect(bearer(calls[1])).toBe("Bearer token-b");
  });

  test("an expired token is sent as it is: the refresh is proxy.ts's job", async () => {
    const expired = jwt(NOW_S - 60);
    cookieJar = { essentia_access_token: expired };
    const client = await createInsForgeServerClient();
    reply = () =>
      Response.json(
        { code: "PGRST303", message: "JWT expired" },
        { status: 401 },
      );
    const { error } = await client.database.from("profiles").select("id");
    expect(bearer(calls[0])).toBe(`Bearer ${expired}`);
    expect(error?.code).toBe("PGRST303");
    expect(calls).toHaveLength(1);
  });
});

describe("the browser client (insforge)", () => {
  // The module keeps one client, so the cases run in this order on purpose.
  const doc = globalThis as unknown as { document?: { cookie: string } };

  test("a fresh cookie is the bearer, nothing is refreshed, and there is no auth", async () => {
    doc.document = { cookie: `x=1; essentia_access_token=${USER_TOKEN}` };
    const { insforge } = await import("@/lib/insforge");
    expect("auth" in insforge).toBe(false);

    await insforge.database.from("blog_posts").select("id");
    const rest = calls.filter((c) => c.url.includes("/rest/v1/"));
    expect(rest).toHaveLength(1);
    expect(bearer(rest[0])).toBe(`Bearer ${USER_TOKEN}`);
    expect(calls.some((c) => c.url.endsWith("/api/auth/refresh"))).toBe(false);
  });

  test("an expired cookie is refreshed through /api/auth/refresh", async () => {
    const renewed = jwt(NOW_S + 7200);
    doc.document = { cookie: `essentia_access_token=${jwt(NOW_S - 5)}` };
    reply = (call) =>
      call.url.endsWith("/api/auth/refresh")
        ? Response.json({ accessToken: renewed })
        : Response.json([]);
    const { insforge } = await import("@/lib/insforge");
    await insforge.database.from("profiles").select("id");
    const refresh = calls.find((c) => c.url.endsWith("/api/auth/refresh"));
    expect(refresh?.method).toBe("POST");
    const rest = calls.find((c) => c.url.includes("/rest/v1/"));
    expect(bearer(rest as Call)).toBe(`Bearer ${renewed}`);
  });

  test("storage upload from the browser carries the token", async () => {
    doc.document = { cookie: `essentia_access_token=${USER_TOKEN}` };
    const { insforge } = await import("@/lib/insforge");
    reply = () => Response.json({ Key: "events/a.webp" });
    await insforge.storage
      .from("events")
      .upload("a.webp", new Blob(["x"]), { upsert: true });
    const upload = calls.find((c) =>
      c.url.includes("/storage/v1/object/events/a.webp"),
    );
    expect(bearer(upload as Call)).toBe(`Bearer ${USER_TOKEN}`);
  });

  test("no cookie and a refused refresh: the query goes out as a visitor", async () => {
    doc.document = { cookie: "" };
    reply = (call) =>
      call.url.endsWith("/api/auth/refresh")
        ? new Response("{}", { status: 401 })
        : Response.json([]);
    const { insforge } = await import("@/lib/insforge");
    await insforge.database.from("testimonials").select("id");
    const rest = calls.find((c) => c.url.includes("/rest/v1/"));
    expect(bearer(rest as Call)).toBe(`Bearer ${ANON}`);
  });
});
