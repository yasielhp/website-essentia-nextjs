import {
  afterAll,
  beforeAll,
  beforeEach,
  describe,
  expect,
  mock,
  spyOn,
  test,
} from "bun:test";

/**
 * Dropping the window's cache tag: it never throws (the write it follows
 * stands), and when it cannot it SAYS so, with the message and nothing else,
 * so a tag that stopped being droppable is found in the log and not five
 * minutes later by a visitor who was shown an old window. `mock.module` is
 * process-wide: the real module is put back afterwards.
 */

const real = { cache: { ...(await import("next/cache")) } };

let dropped: string[] = [];
let fails: unknown = null;
let dropPromoModalCache: typeof import("./refresh").dropPromoModalCache;

beforeAll(async () => {
  mock.module("next/cache", () => ({
    ...real.cache,
    updateTag: (tag: string) => {
      if (fails !== null) throw fails;
      dropped.push(tag);
    },
  }));
  ({ dropPromoModalCache } = await import("./refresh"));
});

afterAll(() => {
  mock.module("next/cache", () => real.cache);
});

beforeEach(() => {
  dropped = [];
  fails = null;
});

describe("dropping the window's cache", () => {
  test("expires the tag the public route reads under, once, and says nothing", () => {
    const log = spyOn(console, "error").mockImplementation(() => {});
    dropPromoModalCache();
    const logged = log.mock.calls.length;
    log.mockRestore();
    expect(dropped).toEqual(["promo-modal"]);
    expect(logged).toBe(0);
  });

  test("a tag that cannot be dropped is logged, by its message alone, and never thrown", () => {
    fails = new Error(
      "updateTag can only be called from within a Server Action",
    );
    const log = spyOn(console, "error").mockImplementation(() => {});
    expect(() => dropPromoModalCache()).not.toThrow();
    const calls = log.mock.calls.map((args) => [...args]);
    log.mockRestore();
    expect(dropped).toEqual([]);
    expect(calls).toEqual([
      [
        "[promo] could not drop the cache:",
        "updateTag can only be called from within a Server Action",
      ],
    ]);
  });

  test("only the message is logged: not the error object, with its stack and whatever it holds", () => {
    const error = Object.assign(new Error("no cache here"), {
      token: "secret-token",
    });
    fails = error;
    const log = spyOn(console, "error").mockImplementation(() => {});
    dropPromoModalCache();
    const args = log.mock.calls[0]!;
    log.mockRestore();
    expect(args[1]).toBe("no cache here");
    expect(JSON.stringify(args)).not.toContain("secret-token");
  });

  test("something thrown that is not an error is logged as text", () => {
    fails = "boom";
    const log = spyOn(console, "error").mockImplementation(() => {});
    expect(() => dropPromoModalCache()).not.toThrow();
    const calls = log.mock.calls.map((args) => [...args]);
    log.mockRestore();
    expect(calls).toEqual([["[promo] could not drop the cache:", "boom"]]);
  });
});
