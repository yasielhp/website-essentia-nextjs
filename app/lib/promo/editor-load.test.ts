import { describe, expect, test } from "bun:test";
import { loadFrom, loadPromo } from "./editor-load";
import { defaultPromoModal, type PromoModal } from "./schema";

/**
 * What the page makes of the administrator's read when it opens. The rule it
 * exists for: a read that did not work is a FAILURE the screen offers to try
 * again, never the blank default, which an administrator who then saved would
 * write over the real window.
 */

const saved = (): PromoModal => ({
  ...defaultPromoModal(),
  name: "Bienvenida",
  enabled: true,
  couponCode: "BIENVENIDA10",
  content: {
    es: { eyebrow: "", title: "Hola", body: "", button: "Reservar", url: "" },
    en: { eyebrow: "", title: "Hello", body: "", button: "Book", url: "" },
  },
});
const V = "2026-12-01T09:00:00.000Z";
const ok = (over: Record<string, unknown> = {}) => ({
  ok: true,
  setting: saved(),
  updatedAt: V,
  unreadable: false,
  ...over,
});

describe("an answer that worked", () => {
  test("is the page: the setting, the version it was shown and whether the row could be read", () => {
    expect(loadFrom(ok())).toEqual({
      kind: "ready",
      setting: saved(),
      updatedAt: V,
      unreadable: false,
    });
  });

  // The server's blank default always comes named (`firstWindowDefault`):
  // a window without a name is not one the schema accepts.
  const blank = () => ({
    ...defaultPromoModal(),
    name: "Bienvenida · apertura",
  });

  test("no row yet is a page with no version (null), a first save", () => {
    expect(loadFrom(ok({ setting: blank(), updatedAt: null }))).toEqual({
      kind: "ready",
      setting: blank(),
      updatedAt: null,
      unreadable: false,
    });
  });

  test("a row that was not a window comes as the blank default WITH its version and the flag, so the page can say so", () => {
    expect(loadFrom(ok({ setting: blank(), unreadable: true }))).toMatchObject({
      kind: "ready",
      unreadable: true,
      updatedAt: V,
    });
  });

  test("an unnamed window is not an answer the server sends: a failure", () => {
    expect(loadFrom(ok({ setting: defaultPromoModal() }))).toEqual({
      kind: "failed",
    });
  });
});

describe("anything else is a failure, never the blank default", () => {
  test.each([
    ["the server said it failed", { ok: false, error: "failed" }],
    ["it timed out", { ok: false, error: "timeout" }],
    ["it was forbidden", { ok: false, error: "forbidden" }],
    ["it said ok: false with no reason", { ok: false }],
    [
      "it says ok: false although a whole setting came with it",
      { ok: false, setting: saved(), updatedAt: V, unreadable: false },
    ],
    ["nothing came back", undefined],
    ["null came back", null],
    ["a string came back", "ok"],
    ["a list came back", [ok()]],
    ["a number came back", 200],
    ["ok is not the boolean true", ok({ ok: "true" })],
    ["ok is missing", { setting: saved(), updatedAt: V, unreadable: false }],
    ["the setting is missing", ok({ setting: undefined })],
    ["the setting is null", ok({ setting: null })],
    ["the setting is not a window", ok({ setting: { enabled: true } })],
    [
      "the setting carries a key the schema refuses",
      ok({ setting: { ...saved(), extra: 1 } }),
    ],
    [
      "the setting has markup in a text",
      ok({
        setting: {
          ...saved(),
          content: {
            es: { eyebrow: "", title: "<b>", body: "", button: "x" },
            en: saved().content.en,
          },
        },
      }),
    ],
    ["the version is missing", ok({ updatedAt: undefined })],
    ["the version is a number", ok({ updatedAt: 1764579600000 })],
    ["the version is not an instant", ok({ updatedAt: "yesterday" })],
    [
      "the version has no milliseconds (the next save would be refused)",
      ok({ updatedAt: "2026-12-01T09:00:00Z" }),
    ],
    ["the flag is missing", ok({ unreadable: undefined })],
    ["the flag is a string", ok({ unreadable: "false" })],
  ] as const)("%s", (_name, reply) => {
    expect(loadFrom(reply)).toEqual({ kind: "failed" });
  });

  test("the failure is the same object for everybody: it carries nothing the page could show", () => {
    expect(loadFrom(undefined)).toEqual({ kind: "failed" });
    expect(Object.keys(loadFrom({ ok: false, error: "x" }))).toEqual(["kind"]);
  });
});

describe("running the read", () => {
  test("an answer that worked is the page", async () => {
    expect(await loadPromo(async () => ok())).toMatchObject({ kind: "ready" });
  });

  test("a read that says it failed is a failure", async () => {
    expect(
      await loadPromo(async () => ({ ok: false, error: "failed" })),
    ).toEqual({ kind: "failed" });
  });

  test("a call that rejects (the network, a session that lapsed) is a failure", async () => {
    expect(
      await loadPromo(async () => {
        throw new Error("fetch failed");
      }),
    ).toEqual({ kind: "failed" });
    expect(await loadPromo(() => Promise.reject("boom"))).toEqual({
      kind: "failed",
    });
  });

  test("a call that throws before it returns a promise is a failure too", async () => {
    expect(
      await loadPromo((() => {
        throw new Error("no token");
      }) as () => Promise<unknown>),
    ).toEqual({ kind: "failed" });
  });

  test("an answer that is not the shape the server sends is a failure, not a crash", async () => {
    for (const reply of [undefined, null, "<html>502</html>", 42, {}, []]) {
      expect(await loadPromo(async () => reply)).toEqual({ kind: "failed" });
    }
  });
});
