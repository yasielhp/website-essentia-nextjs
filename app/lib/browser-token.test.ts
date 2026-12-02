import { describe, expect, test } from "bun:test";
import { createBrowserTokenProvider } from "./browser-token";

function jwt(exp: number): string {
  const b64 = (value: unknown) =>
    Buffer.from(JSON.stringify(value)).toString("base64url");
  return `${b64({ alg: "HS256" })}.${b64({ exp })}.sig`;
}

const NOW = 1_800_000_000_000;
const fresh = jwt(NOW / 1000 + 3600);
const stale = jwt(NOW / 1000 - 10);
const fresher = jwt(NOW / 1000 + 7200);

function setup(opts: {
  cookie?: string | null;
  reply?: () => Response | Promise<Response>;
}) {
  const state = { cookies: opts.cookie ?? null, clock: NOW, calls: 0 };
  const provider = createBrowserTokenProvider({
    readCookies: () =>
      state.cookies === null ? "" : `essentia_access_token=${state.cookies}`,
    fetch: async () => {
      state.calls += 1;
      if (!opts.reply) throw new Error("no refresh expected");
      return opts.reply();
    },
    now: () => state.clock,
  });
  return { state, provider };
}

describe("browser token provider", () => {
  test("a fresh cookie is used and nothing is asked", async () => {
    const { state, provider } = setup({ cookie: fresh });
    expect(await provider()).toBe(fresh);
    expect(state.calls).toBe(0);
  });

  test("outside a browser (no cookie string) it answers null without asking", async () => {
    const provider = createBrowserTokenProvider({
      readCookies: () => null,
      fetch: async () => {
        throw new Error("must not be called");
      },
      now: () => NOW,
    });
    expect(await provider()).toBeNull();
  });

  test("a stale cookie is replaced by what the refresh route answers", async () => {
    const { state, provider } = setup({
      cookie: stale,
      reply: () => Response.json({ accessToken: fresher }),
    });
    expect(await provider()).toBe(fresher);
    expect(state.calls).toBe(1);
  });

  test("snake_case in the answer is accepted too", async () => {
    const { provider } = setup({
      cookie: stale,
      reply: () => Response.json({ access_token: fresher }),
    });
    expect(await provider()).toBe(fresher);
  });

  test("an answer with no body falls back to the cookie the route wrote", async () => {
    const { state, provider } = setup({
      cookie: stale,
      reply: () => {
        state.cookies = fresher;
        return new Response(null, { status: 204 });
      },
    });
    expect(await provider()).toBe(fresher);
  });

  test("concurrent callers share one refresh", async () => {
    let release: (r: Response) => void = () => {};
    const gate = new Promise<Response>((resolve) => {
      release = resolve;
    });
    const { state, provider } = setup({ cookie: stale, reply: () => gate });
    const three = Promise.all([provider(), provider(), provider()]);
    release(Response.json({ accessToken: fresher }));
    expect(await three).toEqual([fresher, fresher, fresher]);
    expect(state.calls).toBe(1);
  });

  test("a refusal gives null and is not asked again for a while", async () => {
    const { state, provider } = setup({
      cookie: stale,
      reply: () => new Response("{}", { status: 401 }),
    });
    expect(await provider()).toBeNull();
    expect(await provider()).toBeNull();
    expect(state.calls).toBe(1);
    state.clock += 61_000;
    expect(await provider()).toBeNull();
    expect(state.calls).toBe(2);
  });

  test("once the session is refused and the cookie is gone, nothing is asked until a token shows up again", async () => {
    const { state, provider } = setup({
      cookie: stale,
      reply: () => new Response("{}", { status: 401 }),
    });
    expect(await provider()).toBeNull();
    state.cookies = null;
    state.clock += 10 * 60_000;
    expect(await provider()).toBeNull();
    expect(await provider()).toBeNull();
    expect(state.calls).toBe(1);
  });

  test("a network failure never throws; it is null", async () => {
    const { provider } = setup({
      cookie: stale,
      reply: () => {
        throw new Error("offline");
      },
    });
    expect(await provider()).toBeNull();
  });

  test("a token near its end still serves when the refresh fails, one past it does not", async () => {
    const nearEnd = jwt(NOW / 1000 + 10);
    const a = setup({
      cookie: nearEnd,
      reply: () => new Response("", { status: 500 }),
    });
    expect(await a.provider()).toBe(nearEnd);
    const b = setup({
      cookie: stale,
      reply: () => new Response("", { status: 500 }),
    });
    expect(await b.provider()).toBeNull();
  });

  test("an anonymous visitor makes NO network call, however many queries the page makes", async () => {
    const { state, provider } = setup({
      cookie: null,
      reply: () => new Response("{}", { status: 401 }),
    });
    for (let i = 0; i < 5; i += 1) expect(await provider()).toBeNull();
    state.clock += 10 * 60_000;
    expect(await provider()).toBeNull();
    expect(state.calls).toBe(0);
  });

  test("a page that HAD a token and lost it (the cookie expired while it was open) asks once, and gets the new one", async () => {
    const { state, provider } = setup({
      cookie: fresh,
      reply: () => Response.json({ accessToken: fresher }),
    });
    expect(await provider()).toBe(fresh);
    // An hour later the browser has dropped the cookie.
    state.cookies = null;
    state.clock += 3700_000;
    expect(await provider()).toBe(fresher);
    expect(state.calls).toBe(1);
  });

  test("a page that loaded signed in remembers it even if nothing asked until the cookie expired", async () => {
    // The provider is made while the cookie is there (as at page load) ...
    const state = { cookies: stale as string | null, calls: 0 };
    const provider = createBrowserTokenProvider({
      readCookies: () =>
        state.cookies === null ? "" : `essentia_access_token=${state.cookies}`,
      fetch: async () => {
        state.calls += 1;
        return Response.json({ accessToken: fresher });
      },
      now: () => NOW,
    });
    // ... and first used after the cookie is gone.
    state.cookies = null;
    expect(await provider()).toBe(fresher);
    expect(state.calls).toBe(1);
  });

  test("a cookie that is present and expiring is refreshed with no earlier call", async () => {
    const nearEnd = jwt(NOW / 1000 + 10);
    const { state, provider } = setup({
      cookie: nearEnd,
      reply: () => Response.json({ accessToken: fresher }),
    });
    expect(await provider()).toBe(fresher);
    expect(state.calls).toBe(1);
  });
});
