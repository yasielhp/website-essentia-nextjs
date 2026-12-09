import {
  afterAll,
  afterEach,
  beforeAll,
  beforeEach,
  describe,
  expect,
  mock,
  spyOn,
  test,
} from "bun:test";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import type { PromoSnapshot, PromoWindowEntry } from "@/lib/promo/public";
import { defaultPromoModal, type PromoText } from "@/lib/promo/schema";

/**
 * The real route, with the database's read replaced and Next's cache replaced
 * by a stand-in that does what `unstable_cache` is documented to do and
 * nothing more: it keeps what the function RETURNS, and keeps nothing when the
 * function THROWS. What is under test is what the route does with that:
 * a failure is `{ show: false }` with a quarter minute of CDN cache and is not held against the
 * next visitor; a success is held and served with the cached headers; the
 * options the real cache is given are the tag and the minute.
 */

const real = {
  cache: { ...(await import("next/cache")) },
  load: { ...(await import("@/lib/promo/public-load")) },
};

const W1 = "11111111-1111-4111-8111-111111111111";
const W2 = "22222222-2222-4222-8222-222222222222";
/** The team's name for a window: never in an answer. */
const NAME = "Interno · bienvenida";

const words = (title: string, button: string, url = ""): PromoText => ({
  eyebrow: "",
  title,
  body: "",
  button,
  url,
});

/** One window, open with no dates and no coupon unless told otherwise. */
const windowEntry = (
  over: {
    id?: string;
    startsAt?: string | null;
    endsAt?: string | null;
    es?: PromoText;
    en?: PromoText;
  } = {},
): PromoWindowEntry => ({
  id: over.id ?? W1,
  setting: {
    ...defaultPromoModal(),
    name: NAME,
    enabled: true,
    couponCode: null,
    startsAt: over.startsAt ?? null,
    endsAt: over.endsAt ?? null,
    content: {
      es: over.es ?? words("Hola", "Reservar"),
      en: over.en ?? words("Hello", "Book"),
    },
  },
  coupon: { kind: "unread" },
});

const snapshot = (
  windows: PromoWindowEntry[] = [windowEntry()],
): PromoSnapshot => ({ windows });

let loads = 0;
const resets: (() => void)[] = [];
let next: () => Promise<PromoSnapshot> = async () => snapshot();
const cacheCalls: { keyParts: string[]; options: Record<string, unknown> }[] =
  [];
let GET: (request: Request) => Promise<Response>;
let errors: ReturnType<typeof spyOn>;

beforeAll(async () => {
  mock.module("next/cache", () => ({
    ...real.cache,
    unstable_cache: (
      fn: () => Promise<unknown>,
      keyParts: string[],
      options: Record<string, unknown>,
    ) => {
      cacheCalls.push({ keyParts, options });
      let kept: { value: unknown } | null = null;
      resets.push(() => {
        kept = null;
      });
      return async () => {
        if (kept) return kept.value;
        const value = await fn();
        kept = { value };
        return value;
      };
    },
  }));
  mock.module("@/lib/promo/public-load", () => ({
    ...real.load,
    loadPromoSnapshot: () => {
      loads += 1;
      return next();
    },
  }));
  ({ GET } = await import("./route"));
});

afterAll(() => {
  mock.module("next/cache", () => real.cache);
  mock.module("@/lib/promo/public-load", () => real.load);
});

beforeEach(() => {
  for (const reset of resets) reset();
  loads = 0;
  next = async () => snapshot();
  errors = spyOn(console, "error").mockImplementation(() => {});
});
afterEach(() => errors.mockRestore());

const ask = (query = "?locale=es") =>
  GET(new Request(`https://essentia.test/api/promo-modal${query}`));

describe("GET /api/promo-modal", () => {
  test("hands the real cache the tag and the minute, under a key of its own", () => {
    expect(cacheCalls).toHaveLength(1);
    expect(cacheCalls[0]!.options).toEqual({
      revalidate: 60,
      tags: ["promo-modal"],
    });
    // Not the key of the one-window snapshot (`snapshot`), which an older
    // build may still have kept: that shape is never read as a list. And not
    // the key of the builds before capture windows (`["promo-modal",
    // "windows"]`): a rollback would read a capture window kept by this build
    // as a button window, its code in the public reply.
    expect(cacheCalls[0]!.keyParts).toEqual(["promo-modal", "windows", "v2"]);
  });

  test("of several windows, the one open now is the answer, and the team's name for it is not in it", async () => {
    const past = new Date(Date.now() - 86_400_000).toISOString();
    const future = new Date(Date.now() + 86_400_000).toISOString();
    next = async () =>
      snapshot([
        windowEntry({
          id: W2,
          startsAt: future,
          es: words("Mañana", "Reservar"),
        }),
        windowEntry({ id: W1, startsAt: past, endsAt: future }),
      ]);
    const response = await ask("?locale=es");
    const raw = await response.text();
    expect(JSON.parse(raw)).toMatchObject({
      show: true,
      text: { title: "Hola" },
    });
    expect(raw).not.toContain(NAME);
    expect(raw).not.toContain("name");
    expect(raw).not.toContain(W1);
  });

  test("no window open now is { show: false }, kept like any successful read", async () => {
    const future = new Date(Date.now() + 86_400_000).toISOString();
    next = async () => snapshot([windowEntry({ startsAt: future })]);
    const response = await ask();
    expect(response.headers.get("cache-control")).toBe(
      "public, max-age=0, s-maxage=60, stale-while-revalidate=0",
    );
    expect(await response.json()).toEqual({ show: false });
  });

  test("a snapshot of the shape an older build kept is a failure: { show: false } for a quarter minute, and read again next time", async () => {
    next = async () =>
      ({
        setting: windowEntry().setting,
        coupon: { kind: "unread" },
      }) as unknown as PromoSnapshot;
    const failed = await ask();
    expect(failed.headers.get("cache-control")).toBe(
      "public, max-age=0, s-maxage=15",
    );
    expect(await failed.json()).toEqual({ show: false });
  });

  test("a failure answers { show: false } with a quarter minute of CDN cache, and is NOT kept in the data cache: the next read asks again", async () => {
    next = async () => {
      throw new Error("relation coupons does not exist");
    };
    const failed = await ask();
    expect(failed.status).toBe(200);
    expect(failed.headers.get("cache-control")).toBe(
      "public, max-age=0, s-maxage=15",
    );
    expect(await failed.json()).toEqual({ show: false });

    // The database is back: the very next ask shows the window. Had the
    // failure been kept, this would still be off.
    next = async () => snapshot();
    const recovered = await ask();
    expect(await recovered.json()).toMatchObject({ show: true });
    expect(loads).toBe(2);
  });

  test("a success is kept: the next ask does not read again, and carries the cached headers", async () => {
    const first = await ask();
    const second = await ask("?locale=en");
    expect(loads).toBe(1);
    expect(first.headers.get("cache-control")).toBe(
      "public, max-age=0, s-maxage=60, stale-while-revalidate=0",
    );
    // One entry serves both languages: the language is asked of it per request.
    expect(await first.json()).toMatchObject({
      show: true,
      text: { title: "Hola" },
    });
    expect(await second.json()).toMatchObject({
      show: true,
      text: { title: "Hello" },
    });
  });

  test("no answer, success or failure, carries a cookie", async () => {
    expect((await ask()).headers.has("set-cookie")).toBe(false);
    next = async () => {
      throw new Error("down");
    };
    expect((await ask()).headers.has("set-cookie")).toBe(false);
  });

  test("the address of the button is the one of the language asked for, and null when there is none", async () => {
    next = async () =>
      snapshot([
        windowEntry({
          es: words("Hola", "Reservar", "/es/reserva"),
          en: words("Hello", "Book", ""),
        }),
      ]);
    expect(await (await ask("?locale=es")).json()).toMatchObject({
      show: true,
      href: "/es/reserva",
    });
    expect(await (await ask("?locale=en")).json()).toMatchObject({
      show: true,
      href: null,
    });
  });

  test("an address that is not one answers nothing: no window, and no link to it", async () => {
    next = async () =>
      snapshot([
        windowEntry({ es: words("Hola", "Reservar", "javascript:alert(1)") }),
      ]);
    const response = await ask("?locale=es");
    expect(await response.json()).toEqual({ show: false });
  });

  test("an invalid or missing locale is English; the key set is exactly the shape", async () => {
    for (const query of ["?locale=klingon", "", "?locale="]) {
      const body = await (await ask(query)).json();
      expect(body).toMatchObject({ show: true, text: { title: "Hello" } });
      expect(Object.keys(body).sort()).toEqual([
        "code",
        "delayMs",
        "discount",
        "href",
        "kind",
        "show",
        "text",
        "version",
      ]);
    }
  });

  test("a request whose address cannot be read is still an answer, never an error page", async () => {
    const hostile = { url: "not a url" } as unknown as Request;
    const response = await GET(hostile);
    expect(response.status).toBe(200);
    expect(response.headers.get("cache-control")).toBe(
      "public, max-age=0, s-maxage=15",
    );
    expect(await response.json()).toEqual({ show: false });
  });
});

describe("the route's source", () => {
  const source = readFileSync(join(import.meta.dir, "route.ts"), "utf8");

  test("keeps under the window's tag for the constant's seconds, and calls the loader through the cache only (the kept read is shared with the door that takes an address)", () => {
    const kept = readFileSync(
      join(import.meta.dir, "..", "..", "lib", "promo", "kept-snapshot.ts"),
      "utf8",
    );
    expect(kept).toContain("tags: [PROMO_MODAL_TAG]");
    expect(kept).toContain("revalidate: PROMO_REVALIDATE_SECONDS");
    expect(kept).toContain('["promo-modal", "windows", "v2"]');
    expect(source).toContain("load: keptPromoSnapshot");
    // The route builds no cache of its own: there is ONE kept read.
    expect(source).not.toMatch(/unstable_cache\s*\(|from "next\/cache"/);
  });

  test("takes any Set-Cookie off BOTH its answers", () => {
    expect(source.match(/withoutCookies\(/g)).toHaveLength(2);
  });

  test("never sets a cookie itself", () => {
    expect(source).not.toMatch(/cookies\(|Set-Cookie|set-cookie/);
  });

  test("is a GET and nothing else", () => {
    const methods = [
      ...source.matchAll(/^export\s+(?:async\s+)?function\s+(\w+)/gm),
    ];
    expect(methods.map((m) => m[1])).toEqual(["GET"]);
  });
});

describe("the proxy leaves this route alone", () => {
  // The proxy refreshes the session on whatever its matcher lets through, and
  // that sets cookies: on a public response a CDN may keep, a session handed to
  // the next visitor.
  const proxySource = readFileSync(
    join(import.meta.dir, "..", "..", "..", "proxy.ts"),
    "utf8",
  );
  const matcher = /matcher:\s*\[\s*"([^"]+)"\s*,?\s*\]/
    .exec(proxySource)![1]!
    .replace(/\\\\/g, "\\");
  // Next reads each matcher as a path pattern; its one group is a plain
  // regular expression, which is how the test reads it too.
  const runs = (path: string) => new RegExp(`^${matcher}$`).test(path);

  test("the matcher does not run on /api/promo-modal", () => {
    expect(runs("/api/promo-modal")).toBe(false);
    expect(runs("/api/promo-modal?locale=es".split("?")[0]!)).toBe(false);
    expect(runs("/api/promo-modal/x")).toBe(false);
  });

  test("a bare prefix would also have skipped a sibling route: only the route itself is left out", () => {
    for (const path of ["/api/promo-modalx", "/api/promo-modal-admin"]) {
      expect({ path, runs: runs(path) }).toEqual({ path, runs: true });
    }
  });

  test("and still runs on the rest, the API included", () => {
    for (const path of [
      "/",
      "/booking",
      "/es/reserva",
      "/account",
      "/dashboard/settings/welcome-window",
      "/api/checkout/booking-session",
      "/api/google/calendar/freebusy",
    ]) {
      expect({ path, runs: runs(path) }).toEqual({ path, runs: true });
    }
    // What it already left out stays left out.
    for (const path of ["/_next/static/x", "/monitoring", "/opengraph-image"]) {
      expect({ path, runs: runs(path) }).toEqual({ path, runs: false });
    }
  });

  test("nothing else about the proxy changed: the two rules above the matcher are still there", () => {
    expect(proxySource).toContain(
      "const NON_LOCALE = /^\\/(dashboard|account|api|oauth)(\\/|$)/;",
    );
    // The session refresh (`planSessionUpdate`, `app/lib/auth-session.ts`)
    // still runs on whatever the matcher lets through.
    expect(proxySource).toContain("await planSessionUpdate(");
  });
});
