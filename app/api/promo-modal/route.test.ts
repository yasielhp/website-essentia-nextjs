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
import type { PromoSnapshot } from "@/lib/promo/public";
import { defaultPromoModal } from "@/lib/promo/schema";

/**
 * The real route, with the database's read replaced and Next's cache replaced
 * by a stand-in that does what `unstable_cache` is documented to do and
 * nothing more: it keeps what the function RETURNS, and keeps nothing when the
 * function THROWS. What is under test is what the route does with that:
 * a failure is `{ show: false }` with `no-store` and is not held against the
 * next visitor; a success is held and served with the cached headers; the
 * options the real cache is given are the tag and the five minutes.
 */

const real = {
  cache: { ...(await import("next/cache")) },
  load: { ...(await import("@/lib/promo/public-load")) },
};

const snapshot = (over: Partial<PromoSnapshot> = {}): PromoSnapshot => ({
  setting: {
    ...defaultPromoModal(),
    enabled: true,
    couponCode: null,
    content: {
      es: { eyebrow: "", title: "Hola", body: "", button: "Reservar" },
      en: { eyebrow: "", title: "Hello", body: "", button: "Book" },
    },
  },
  coupon: { kind: "unread" },
  ...over,
});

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
  test("hands the real cache the tag and the five minutes, under a key of its own", () => {
    expect(cacheCalls).toHaveLength(1);
    expect(cacheCalls[0]!.options).toEqual({
      revalidate: 300,
      tags: ["promo-modal"],
    });
    expect(cacheCalls[0]!.keyParts).toEqual(["promo-modal", "snapshot"]);
  });

  test("a failure answers { show: false } with no-store, and is NOT kept: the next visitor asks again", async () => {
    next = async () => {
      throw new Error("relation coupons does not exist");
    };
    const failed = await ask();
    expect(failed.status).toBe(200);
    expect(failed.headers.get("cache-control")).toBe("no-store");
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
      "public, max-age=60, s-maxage=300, stale-while-revalidate=60",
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

  test("an invalid or missing locale is English; the key set is exactly the shape", async () => {
    for (const query of ["?locale=klingon", "", "?locale="]) {
      const body = await (await ask(query)).json();
      expect(body).toMatchObject({ show: true, text: { title: "Hello" } });
      expect(Object.keys(body).sort()).toEqual([
        "code",
        "delayMs",
        "discount",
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
    expect(response.headers.get("cache-control")).toBe("no-store");
    expect(await response.json()).toEqual({ show: false });
  });
});

describe("the route's source", () => {
  const source = readFileSync(join(import.meta.dir, "route.ts"), "utf8");

  test("keeps under the window's tag for the constant's seconds, and calls the loader through the cache only", () => {
    expect(source).toContain("tags: [PROMO_MODAL_TAG]");
    expect(source).toContain("revalidate: PROMO_REVALIDATE_SECONDS");
    expect(source).toContain("load: cachedSnapshot");
  });

  test("is a GET and nothing else", () => {
    const methods = [
      ...source.matchAll(/^export\s+(?:async\s+)?function\s+(\w+)/gm),
    ];
    expect(methods.map((m) => m[1])).toEqual(["GET"]);
  });
});
